import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Paperclip, Plus, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { ApiError } from "../../lib/api.ts";
import { useI18n } from "../../lib/i18n.tsx";
import { useFeedback } from "../../lib/ui.tsx";
import { checkUploads, fileHref, fileSize, type Item, type ItemFile, listFiles, removeFile, uploadFile } from "./api.ts";
import { usePeople } from "./usePeople.ts";
import "./files.css";

const POLL_MS = 15_000;

type T = ReturnType<typeof useI18n>["t"];
type Upload = { key: number; name: string; sent: number };

/** What a refusal from collab says to the person, by its code. */
export function refusal(t: T, describe: (error: Error) => string, error: unknown, name: string): string {
	const code = error instanceof ApiError ? error.code : "";
	switch (code) {
		case "file_too_large":
			return t("{name} is over 5 MB, so it wasn't added.", { name });
		case "too_many_files":
			return t("A task holds at most 10 files. Remove one to add {name}.", { name });
		case "account_file_limit":
			return t("Your files have reached 50 MB, so {name} wasn't added. Removing files or deleting old tasks frees space.", { name });
		case "tenant_file_limit":
			return t("Your organization's files have reached their limit, so {name} wasn't added. Removing files or deleting old tasks frees space.", { name });
		case "bad_name":
			return t("{name} can't be used as a file name. Rename it and try again.", { name });
		default:
			return error instanceof Error ? describe(error) : t("Something went wrong. Try again.");
	}
}

/** Whether paste is for a text field, which keeps it. */
function typing(target: EventTarget | null): boolean {
	return target instanceof HTMLElement && (target.isContentEditable || target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.tagName === "SELECT");
}

/**
 * The task's files (文件): what people and agent teammates hand each other, such as a spec, a screenshot or a report. A
 * file downloads through the module proxy with the person's own session. Whoever may edit the task adds by button, drop or
 * paste; whoever added a file, and the task's owners, remove it.
 */
export function TaskFiles({ item, canEdit, me }: { item: Item; canEdit: boolean; me: string }) {
	const { t, describe, ago } = useI18n();
	const { name } = usePeople();
	const { confirm } = useFeedback();
	const client = useQueryClient();
	const picker = useRef<HTMLInputElement>(null);
	const [uploads, setUploads] = useState<Upload[]>([]);
	const [problems, setProblems] = useState<string[]>([]);
	const [dragging, setDragging] = useState(false);
	const [removing, setRemoving] = useState<string>();
	const nextKey = useRef(1);
	const files = useQuery({ queryKey: ["files", item.id], queryFn: () => listFiles(item.id), refetchInterval: POLL_MS });
	const list = files.data ?? [];
	const isOwner = item.owners.includes(me);
	const refresh = () => {
		void client.invalidateQueries({ queryKey: ["files", item.id] });
		void client.invalidateQueries({ queryKey: ["events", item.id] });
	};

	// One upload per file, one after another, so collab's limits count each before the next.
	const add = async (picked: File[]) => {
		if (picked.length === 0) return;
		const current = (await client.fetchQuery({ queryKey: ["files", item.id], queryFn: () => listFiles(item.id) }).catch(() => list)) ?? list;
		const { ok, tooLarge, tooMany } = checkUploads(picked, current, me);
		const found = [
			...tooLarge.map((file) => t("{name} is over 5 MB, so it wasn't added.", { name: file.name })),
			...tooMany.map((file) => t("A task holds at most 10 files. Remove one to add {name}.", { name: file.name })),
		];
		setProblems(found);
		const queued = ok.map((file) => ({ file, upload: { key: nextKey.current++, name: file.name, sent: 0 } }));
		setUploads((was) => [...was, ...queued.map((each) => each.upload)]);
		for (const { file, upload } of queued) {
			try {
				await uploadFile(item.id, file, file.name, (sent) => setUploads((was) => was.map((each) => (each.key === upload.key ? { ...each, sent } : each))));
				refresh();
			} catch (error) {
				setProblems((was) => [...was, refusal(t, describe, error, file.name)]);
			} finally {
				setUploads((was) => was.filter((each) => each.key !== upload.key));
			}
		}
	};
	const addRef = useRef(add);
	addRef.current = add;

	// A pasted file, such as a screenshot, joins the task when nothing that takes text has the focus.
	useEffect(() => {
		if (!canEdit) return;
		const onPaste = (event: ClipboardEvent) => {
			const pasted = [...(event.clipboardData?.files ?? [])];
			if (pasted.length === 0 || typing(event.target)) return;
			event.preventDefault();
			void addRef.current(pasted);
		};
		document.addEventListener("paste", onPaste);
		return () => document.removeEventListener("paste", onPaste);
	}, [canEdit]);

	const askRemove = async (file: ItemFile) => {
		if (!(await confirm({ title: t("Remove {name}?", { name: file.name }), body: t("It's removed from the task for everyone on it."), action: t("Remove"), danger: true }))) return;
		setRemoving(file.id);
		try {
			await removeFile(item.id, file.id);
			setProblems([]);
			refresh();
		} catch (error) {
			setProblems([error instanceof Error ? describe(error) : t("Something went wrong. Try again.")]);
		} finally {
			setRemoving(undefined);
		}
	};

	if (list.length === 0 && uploads.length === 0 && !canEdit) return null;
	return (
		<div
			className={dragging ? "side-group task-files dragging" : "side-group task-files"}
			data-testid="task-files"
			onDragOver={
				canEdit
					? (event) => {
							if (!event.dataTransfer.types.includes("Files")) return;
							event.preventDefault();
							setDragging(true);
						}
					: undefined
			}
			onDragLeave={() => setDragging(false)}
			onDrop={
				canEdit
					? (event) => {
							event.preventDefault();
							setDragging(false);
							void add([...event.dataTransfer.files]);
						}
					: undefined
			}
		>
			<h2>{t("Files")}</h2>
			{list.length > 0 && (
				<ul className="people files-list">
					{list.map((file) => {
						const by = file.added_by_name !== undefined && file.added_by_name !== "" ? file.added_by_name : name(file.added_by);
						return (
							<li key={file.id}>
								<Paperclip size={14} aria-hidden="true" />
								<span className="file-part">
									<a href={fileHref(item.id, file.id)} download={file.name} title={t("Download {name}", { name: file.name })}>
										{file.name} <span className="quiet">· {fileSize(file.size)}</span>
									</a>
									<span className="quiet small file-by">
										{by} · <time dateTime={file.created_at}>{ago(Date.parse(file.created_at))}</time>
									</span>
								</span>
								{canEdit && (file.added_by === me || isOwner) && (
									<button type="button" className="icon-button" aria-label={t("Remove {name}", { name: file.name })} disabled={removing === file.id} onClick={() => void askRemove(file)}>
										<X size={14} aria-hidden="true" />
									</button>
								)}
							</li>
						);
					})}
				</ul>
			)}
			{uploads.length > 0 && (
				<ul className="files-uploading">
					{uploads.map((upload) => (
						<li key={upload.key}>
							<span className="quiet small">{t("Adding {name}", { name: upload.name })}</span>
							<progress max={1} value={upload.sent} aria-label={t("Adding {name}", { name: upload.name })} />
						</li>
					))}
				</ul>
			)}
			{problems.map((problem) => (
				<p key={problem} className="inline-error" role="alert">
					{problem}
				</p>
			))}
			{canEdit && (
				<>
					<button type="button" className="ghost small" onClick={() => picker.current?.click()}>
						<Plus size={13} aria-hidden="true" /> {t("Add file")}
					</button>
					<p className="quiet small">{t("Or drop or paste files here, up to 5 MB each.")}</p>
					<input
						ref={picker}
						type="file"
						multiple
						hidden
						aria-label={t("Add file")}
						onChange={(event) => {
							const picked = [...(event.target.files ?? [])];
							event.target.value = "";
							void add(picked);
						}}
					/>
				</>
			)}
		</div>
	);
}
