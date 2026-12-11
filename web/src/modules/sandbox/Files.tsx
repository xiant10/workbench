import { useQuery } from "@tanstack/react-query";
import { Download, FileText, Folder, FolderOpen, Link2, X } from "lucide-react";
import { Fragment, useEffect, useRef, useState } from "react";
import type { SessionInfo } from "../../lib/agent.ts";
import { useI18n } from "../../lib/i18n.tsx";
import { fileHref, onUploadsChanged, simulated, sizeOf, workspaceFiles, type WorkspaceFile } from "./api.ts";
import "./sandbox.css";

/**
 * A conversation's 文件 (Files): its workspace's files, for its owner, once it has a workspace. It reads again whenever
 * a tool call in the conversation finishes or a file is uploaded, so a new file appears without a reload; an upload
 * waiting for the sandbox's next start shows as one. A test chat's throwaway workspace is never shown.
 */
export function SessionFiles({ session, finishedTools = 0 }: { session: SessionInfo; agent: string; finishedTools?: number }) {
	const { t, dateTime } = useI18n();
	const [open, setOpen] = useState(false);
	const panel = useRef<HTMLDivElement>(null);
	const trigger = useRef<HTMLButtonElement>(null);
	const hidden = simulated(session.metadata);
	// An upload changes the files too.
	const [uploads, setUploads] = useState(0);
	useEffect(() => onUploadsChanged((id) => id === session.sessionId && setUploads((n) => n + 1)), [session.sessionId]);
	const files = useQuery({
		queryKey: ["sandbox", "files", session.sessionId, finishedTools, uploads],
		queryFn: () => workspaceFiles(session.sessionId),
		enabled: !hidden,
		retry: false,
		placeholderData: (previous) => previous,
	});
	useEffect(() => {
		if (!open) return;
		const close = (event: KeyboardEvent) => {
			if (event.key === "Escape") {
				setOpen(false);
				trigger.current?.focus();
			}
		};
		window.addEventListener("keydown", close);
		return () => window.removeEventListener("keydown", close);
	}, [open]);
	if (hidden || files.data === undefined) return null;
	const list = files.data;
	const shown = list.filter((file) => file.type !== "dir");
	return (
		<div className="sandbox-files">
			<button ref={trigger} type="button" className="ghost" aria-expanded={open} onClick={() => setOpen(!open)} data-testid="workspace-files">
				<FolderOpen size={15} aria-hidden="true" />
				<span className="label">{t("Files")}</span>
				{shown.length > 0 && <span className="badge">{shown.length}</span>}
			</button>
			{open && (
				<div ref={panel} className="sandbox-panel" role="dialog" aria-label={t("Files")}>
					<header>
						<strong>{t("Files")}</strong>
						<span className="muted">{t("This conversation's workspace")}</span>
						<span className="spacer" />
						<button type="button" className="ghost small" aria-label={t("Close")} onClick={() => setOpen(false)}>
							<X size={14} aria-hidden="true" />
						</button>
					</header>
					{list.length === 0 ? (
						<p className="muted sandbox-empty">{t("No files yet")}</p>
					) : (
						<ul>
							{list.map((file) => (
								<FileRow key={file.path} file={file} sessionId={session.sessionId} when={dateTime(file.modified)} />
							))}
						</ul>
					)}
				</div>
			)}
		</div>
	);
}

function FileRow({ file, sessionId, when }: { file: WorkspaceFile; sessionId: string; when: string }) {
	const { t } = useI18n();
	const depth = file.path.split("/").length - 1;
	const name = file.path.split("/").pop() ?? file.path;
	const Icon = file.type === "dir" ? Folder : file.type === "link" ? Link2 : FileText;
	return (
		<li style={{ paddingInlineStart: `${0.6 + depth}rem` }}>
			<Icon size={14} aria-hidden="true" />
			{/* The name on a line of its own, whole: files an agent makes often differ only at the end. */}
			<span className="sandbox-about">
				<span className="sandbox-name">
					{/* A long name wraps at its joints, and keeps its extension whole. */}
					{name.split(/(?<=[_\-\s])|(?=\.[^.]+$)/).map((part, index) => (
						<Fragment key={index}>
							{index > 0 && <wbr />}
							{part}
						</Fragment>
					))}
				</span>
				{file.type === "file" && (
					<span className="muted sandbox-when">
						{sizeOf(file.size)} · {when}
					</span>
				)}
			</span>
			{file.type === "file" && (
				<a className="button ghost small" href={fileHref(sessionId, file.path)} download={name} aria-label={t("Download {name}", { name })}>
					<Download size={13} aria-hidden="true" />
				</a>
			)}
		</li>
	);
}
