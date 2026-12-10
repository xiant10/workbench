import { Pencil } from "lucide-react";
import { useLayoutEffect, useRef, useState } from "react";
import { Markdown } from "../../conversation/Markdown.tsx";
import { useI18n } from "../../lib/i18n.tsx";

/**
 * A task's description, read as text: Markdown, rendered as an agent's reply is, so links ask first and images show as
 * their text. Its editor clicks it, or Edit, to change it in a box that grows with it and closes when they leave it; the
 * change goes to the page's draft, saved with Save like the rest.
 */
export function TaskDescription({ value, canEdit, onChange }: { value: string; canEdit: boolean; onChange(value: string): void }) {
	const { t } = useI18n();
	const [editing, setEditing] = useState(false);
	const box = useRef<HTMLTextAreaElement>(null);
	useLayoutEffect(() => {
		const element = box.current;
		if (!editing || element === null) return;
		element.style.height = "auto";
		element.style.height = `${element.scrollHeight + 2}px`;
	}, [editing, value]);
	useLayoutEffect(() => {
		if (editing) box.current?.focus();
	}, [editing]);

	if (editing && canEdit) {
		return (
			<div className="task-description">
				<textarea ref={box} value={value} maxLength={20_000} aria-label={t("Description")} placeholder={t("Add a description")} onChange={(event) => onChange(event.target.value)} onBlur={() => setEditing(false)} />
			</div>
		);
	}
	if (value.trim() === "") {
		return canEdit ? (
			<div className="task-description">
				<button type="button" className="ghost small task-description-empty" onClick={() => setEditing(true)}>
					{t("Add a description")}
				</button>
			</div>
		) : null;
	}
	return (
		<div className="task-description">
			{/* A click on a link inside opens it, not the editor. */}
			<div
				className={`task-description-text${canEdit ? " editable" : ""}`}
				aria-label={t("Description")}
				onClick={(event) => {
					if (canEdit && !(event.target instanceof Element && event.target.closest("a, button"))) setEditing(true);
				}}
			>
				<Markdown text={value} />
			</div>
			{canEdit && (
				<button type="button" className="ghost small task-description-edit" aria-label={t("Edit description")} title={t("Edit description")} onClick={() => setEditing(true)}>
					<Pencil size={14} aria-hidden="true" />
				</button>
			)}
		</div>
	);
}
