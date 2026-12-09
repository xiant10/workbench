import { Markdown } from "../../conversation/Markdown.tsx";

/**
 * Text someone wrote on a task: a comment, a report, a note or an answer. An agent writes Markdown, so an agent account's
 * text (its ID starts with acc_, as auth-server issues them) renders as Markdown; a person's stays as typed, line breaks kept.
 */
export function Said({ text, by, className = "" }: { text: string; by: string | undefined; className?: string }) {
	if (by?.startsWith("acc_"))
		return (
			<div className={`said-markdown ${className}`.trim()}>
				<Markdown text={text} />
			</div>
		);
	return <div className={`plain ${className}`.trim()}>{text}</div>;
}
