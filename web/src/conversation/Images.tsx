import { useQuery } from "@tanstack/react-query";
import { Image as ImageIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { rpc } from "../lib/api.ts";
import { useI18n } from "../lib/i18n.tsx";
import "./images.css";
import { sentImages } from "./sentImages.ts";

type ImageAnswer = { mimeType: string; data: string };

/** One image of the session, read once per page through `session.image`. */
function useImage(agent: string | undefined, sessionId: string | undefined, imageId: string) {
	return useQuery({
		queryKey: ["session-image", sessionId, imageId],
		queryFn: async () => {
			const image = await rpc<ImageAnswer>(agent ?? "", "session.image", { imageId }, sessionId);
			return `data:${image.mimeType};base64,${image.data}`;
		},
		enabled: agent !== undefined && sessionId !== undefined,
		staleTime: Number.POSITIVE_INFINITY,
		gcTime: Number.POSITIVE_INFINITY,
		retry: false,
	});
}

function Thumbnail({ url, label, onOpen }: { url: string; label: string; onOpen(url: string): void }) {
	return (
		<li>
			<button type="button" className="message-image" aria-label={label} title={label} onClick={() => onOpen(url)}>
				<img src={url} alt="" />
			</button>
		</li>
	);
}

function Stored({ agent, sessionId, imageId, label, onOpen }: { agent?: string; sessionId?: string; imageId: string; label: string; onOpen(url: string): void }) {
	const image = useImage(agent, sessionId, imageId);
	if (image.data === undefined) {
		return (
			<li>
				<span className={image.isError ? "message-image missing" : "message-image loading"} aria-label={label}>
					<ImageIcon size={16} aria-hidden="true" />
				</span>
			</li>
		);
	}
	return <Thumbnail url={image.data} label={label} onOpen={onOpen} />;
}

/** The full image, over the page. Esc, the close button or a click outside closes it. */
function Viewer({ url, onClose }: { url: string; onClose(): void }) {
	const { t } = useI18n();
	const dialog = useRef<HTMLDialogElement>(null);
	useEffect(() => {
		const element = dialog.current;
		if (element !== null && !element.open) element.showModal?.();
	}, []);
	return (
		<dialog ref={dialog} className="image-viewer" aria-label={t("Image")} onClose={onClose} onClick={(event) => event.target === event.currentTarget && onClose()}>
			<img src={url} alt={t("Image")} />
			<button type="button" className="close" onClick={onClose}>
				{t("Close")}
			</button>
		</dialog>
	);
}

/**
 * A user message's pictures: what this page sent, else the transcript's, read by ID; a message that only says how many
 * (an older harness) shows the count.
 */
export function MessageImages({ agent, sessionId, requestId, imageIds, count, local }: { agent?: string; sessionId?: string; requestId?: string; imageIds?: string[]; count?: number; local?: string[] }) {
	const { t } = useI18n();
	const [open, setOpen] = useState<string>();
	const urls = local ?? (requestId === undefined ? undefined : sentImages(requestId));
	const total = urls?.length ?? imageIds?.length ?? count ?? 0;
	if (total === 0) return null;
	const label = (n: number) => t("Image {n} of {total}", { n, total });
	if (urls === undefined && imageIds === undefined) {
		return (
			<div className="image-count">
				<ImageIcon size={14} aria-label={t("Images")} /> {count}
			</div>
		);
	}
	return (
		<>
			<ul className="message-images">
				{urls !== undefined
					? urls.map((url, index) => <Thumbnail key={url.slice(-48) + index} url={url} label={label(index + 1)} onOpen={setOpen} />)
					: (imageIds ?? []).map((id, index) => <Stored key={id} agent={agent} sessionId={sessionId} imageId={id} label={label(index + 1)} onOpen={setOpen} />)}
			</ul>
			{open !== undefined && <Viewer url={open} onClose={() => setOpen(undefined)} />}
		</>
	);
}
