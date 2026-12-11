import { Download, FileText } from "lucide-react";
import type { SentFile } from "../lib/agent.ts";
import { useI18n } from "../lib/i18n.tsx";
import { sizeOf } from "./files.ts";
import "./files.css";

/**
 * A sent message's files, a chip each: `name · size`. Where the conversation's files can be read, the chip downloads
 * the file from its workspace.
 */
export function MessageFiles({ files, href }: { files?: SentFile[]; href?: (path: string) => string | undefined }) {
	const { t } = useI18n();
	if (files === undefined || files.length === 0) return null;
	return (
		<ul className="message-files" aria-label={t("Files")}>
			{files.map((file, index) => {
				const label = `${file.name} · ${sizeOf(file.size)}`;
				const link = href?.(file.path);
				return (
					<li key={`${file.path}-${index}`}>
						{link === undefined ? (
							<span title={file.path}>
								<FileText size={13} aria-hidden="true" />
								<span className="file-name">{label}</span>
							</span>
						) : (
							<a href={link} download={file.name} title={t("Download {name}", { name: file.name })}>
								<Download size={13} aria-hidden="true" />
								<span className="file-name">{label}</span>
							</a>
						)}
					</li>
				);
			})}
		</ul>
	);
}
