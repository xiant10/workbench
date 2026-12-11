import { FileText, X } from "lucide-react";
import { useState } from "react";
import type { FilePart, PromptInput } from "../lib/agent.ts";
import { ApiError } from "../lib/api.ts";
import { useI18n } from "../lib/i18n.tsx";
import type { Uploaded } from "../modules/types.ts";
import { sizeOf } from "./files.ts";
import "./files.css";

/** What a harness with `images` takes (contracts/agent): 4 pictures of at most 5 MB each, in these types. */
export const MAX_IMAGE_BYTES = 5 << 20;
export const MAX_IMAGES = 4;
export const IMAGE_TYPES = ["image/png", "image/jpeg", "image/webp", "image/gif"];

/** What a harness with `files` takes: 10 files of at most 5 MB each; one of at most 50 KB that's UTF-8 goes whole. */
const MAX_FILE_BYTES = 5 << 20;
const MAX_FILES = 10;
const MAX_TEXT_BYTES = 50 << 10;

/** `id` tells two copies of one picture apart. */
export type Image = { id: number; name: string; data: string; mimeType: string; url: string };

/**
 * A file on its way into the conversation's workspace. `image` also goes as a picture, and `text` whole, both read
 * here; `uploaded` is t10-sandbox's answer, with a document's first text.
 */
export type Attachment = {
	id: number;
	name: string;
	size: number;
	mimeType: string;
	image?: Image;
	text?: string;
	progress: number;
	uploaded?: Uploaded;
	abort: AbortController;
	/** Where it went, so it's removed from there. */
	to: ComposerUploads;
};

/** Where a session reporting `files` puts what's attached. */
export type ComposerUploads = {
	upload(file: File, onProgress: (fraction: number) => void, signal: AbortSignal): Promise<Uploaded>;
	remove(id: string): Promise<void>;
};

/** Kinds that are never text, whatever their bytes decode as: t10-sandbox reads a document's start itself. */
const NOT_TEXT = /^(image|audio|video)\/|^application\/(pdf|zip|vnd\.openxmlformats|vnd\.ms-|msword|octet-stream)/;

/** Whether decoded bytes read as text: no control characters but tabs, line ends and form feeds. */
export function readsAsText(text: string): boolean {
	return text !== "" && !/[\u0000-\u0008\u000b\u000e-\u001f\u007f]/.test(text);
}

/** The file's whole text, when it's UTF-8 of at most 50 KB: the model reads it better than a note. */
async function smallText(file: File): Promise<string | undefined> {
	if (file.size > MAX_TEXT_BYTES || NOT_TEXT.test(file.type) || /\.(pdf|docx?|xlsx?|pptx?|zip)$/i.test(file.name)) return undefined;
	try {
		const text = new TextDecoder("utf-8", { fatal: true }).decode(await file.arrayBuffer());
		return readsAsText(text) ? text : undefined;
	} catch {
		return undefined;
	}
}

/** A message's file parts: each upload, with its text, or a document's first text marked as an excerpt. */
export function fileParts(attachments: readonly Pick<Attachment, "text" | "uploaded">[]): FilePart[] {
	return attachments.flatMap(({ text, uploaded }) => {
		if (uploaded === undefined) return [];
		const part: FilePart = { type: "file", uploadId: uploaded.id, name: uploaded.name, path: uploaded.path, mimeType: uploaded.mimeType, size: uploaded.size };
		if (text !== undefined) return [{ ...part, text }];
		if (uploaded.excerpt !== undefined && uploaded.excerpt !== "") return [{ ...part, text: uploaded.excerpt, excerpt: true }];
		return [part];
	});
}

let nextImage = 0;

export function readImage(file: File): Promise<Image> {
	return new Promise((resolve, reject) => {
		const reader = new FileReader();
		reader.onerror = () => reject(reader.error);
		reader.onload = () => {
			const url = reader.result as string;
			resolve({ id: (nextImage += 1), name: file.name, data: url.slice(url.indexOf(",") + 1), mimeType: file.type, url });
		};
		reader.readAsDataURL(file);
	});
}

/** A prompt: what was typed, then pictures, then a part per file. Text alone stays a string. */
export function promptOf(typed: string, pictures: readonly Image[], attachments: readonly Attachment[]): { input: PromptInput; images: number } {
	const all = [...pictures, ...attachments.flatMap((a) => (a.image === undefined ? [] : [a.image]))];
	const files = fileParts(attachments);
	if (all.length === 0 && files.length === 0) return { input: typed, images: 0 };
	return { input: [...(typed === "" ? [] : [{ type: "text" as const, text: typed }]), ...all.map(({ data, mimeType }) => ({ type: "image" as const, data, mimeType })), ...files], images: all.length };
}

/** The files attached to a message being written, each uploading as it's added. `setProblem` says what wasn't taken. */
export function useAttachments(setProblem: (text: string) => void) {
	const { t } = useI18n();
	const [attachments, setAttachments] = useState<Attachment[]>([]);
	/** Why an upload was refused, in the person's words. */
	const refusal = (name: string, error: unknown) => {
		if (error instanceof ApiError && error.status === 413) {
			if (/your uploads/i.test(error.message)) return t("Your uploads have reached 50 MB. Deleting old conversations frees space.");
			if (/workspace/i.test(error.message)) return t("{name} doesn't fit in this conversation's workspace.", { name });
			return t("{name} is over the 5 MB limit.", { name });
		}
		return t("{name} couldn't be uploaded. Try attaching it again.", { name });
	};
	const remove = (attachment: Attachment) => {
		setAttachments((current) => current.filter((other) => other.id !== attachment.id));
		attachment.abort.abort();
		if (attachment.uploaded !== undefined) void attachment.to.remove(attachment.uploaded.id).catch(() => undefined);
	};
	/** Any file, uploaded as it's added: a session with `files`. */
	const add = async (chosen: File[], to: ComposerUploads, { images, taken = 0 }: { images: boolean; taken?: number }) => {
		let count = attachments.length;
		let pictures = taken + attachments.filter((a) => a.image !== undefined).length;
		for (const candidate of chosen) {
			if (candidate.size > MAX_FILE_BYTES) {
				setProblem(t("{name} is over the 5 MB limit.", { name: candidate.name }));
				continue;
			}
			if (count >= MAX_FILES) {
				setProblem(t("A message can carry at most 10 files. {name} wasn't added.", { name: candidate.name }));
				continue;
			}
			count += 1;
			const attachment: Attachment = { id: (nextImage += 1), name: candidate.name, size: candidate.size, mimeType: candidate.type, progress: 0, abort: new AbortController(), to };
			// The first 4 pictures also go as pictures, while the model reads them; later ones as files only.
			if (images && IMAGE_TYPES.includes(candidate.type) && pictures < MAX_IMAGES) {
				pictures += 1;
				try {
					attachment.image = await readImage(candidate);
				} catch {
					// Still a file.
				}
			}
			const text = await smallText(candidate);
			if (text !== undefined) attachment.text = text;
			setAttachments((current) => [...current, attachment]);
			const progress = (fraction: number) => setAttachments((current) => current.map((a) => (a.id === attachment.id ? { ...a, progress: fraction } : a)));
			to
				.upload(candidate, progress, attachment.abort.signal)
				.then((uploaded) => {
					if (attachment.abort.signal.aborted) {
						void to.remove(uploaded.id).catch(() => undefined);
						return;
					}
					setAttachments((current) => current.map((a) => (a.id === attachment.id ? { ...a, uploaded, progress: 1 } : a)));
				})
				.catch((error: unknown) => {
					setAttachments((current) => current.filter((a) => a.id !== attachment.id));
					if (!attachment.abort.signal.aborted) setProblem(refusal(candidate.name, error));
				});
		}
	};
	return { attachments, uploading: attachments.some((a) => a.uploaded === undefined), add, remove, refusal, clear: () => setAttachments([]) };
}

/** What's attached, with each upload's progress. */
export function AttachedFiles({ attachments, disabled, onRemove }: { attachments: readonly Attachment[]; disabled: boolean; onRemove(attachment: Attachment): void }) {
	const { t } = useI18n();
	if (attachments.length === 0) return null;
	return (
		<ul className="file-attachments" aria-label={t("Attached files")}>
			{attachments.map((attachment) => (
				<li key={attachment.id} className={attachment.uploaded === undefined ? "uploading" : undefined}>
					{attachment.image !== undefined ? <img src={attachment.image.url} alt="" /> : <FileText size={16} aria-hidden="true" />}
					<span className="file-name" title={attachment.name}>
						{attachment.name}
					</span>
					<span className="muted">
						{attachment.uploaded === undefined ? t("Uploading {percent}%", { percent: Math.round(attachment.progress * 100) }) : sizeOf(attachment.size)}
					</span>
					<button type="button" className="ghost small" disabled={disabled} aria-label={t("Remove {name}", { name: attachment.name })} onClick={() => onRemove(attachment)}>
						<X size={12} aria-hidden="true" />
					</button>
				</li>
			))}
		</ul>
	);
}
