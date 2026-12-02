import { useMutation } from "@tanstack/react-query";
import { ScrollText } from "lucide-react";
import { useState } from "react";
import { useI18n } from "../../lib/i18n.tsx";
import { Dialog } from "../../lib/ui.tsx";
import { setCharter, type WorkGroup } from "./api.ts";
import { usePeople } from "./usePeople.ts";

/** At most 8 KiB, as collab keeps it. */
const MAX_CHARTER = 8 * 1024;

/**
 * A list's charter: its owners' conventions and definition of done, which every holder's brief carries, so they're written once
 * and not in each teammate's instructions. Everyone on the list reads it; only an owner edits it.
 */
export function WorkGroupCharter({ list, isOwner, onSaved }: { list: WorkGroup; isOwner: boolean; onSaved(): void }) {
	const { t, dateTime } = useI18n();
	const { name } = usePeople();
	const [editing, setEditing] = useState(false);
	const charter = list.charter;
	if (charter === undefined && !isOwner) return null;
	return (
		<section className="list-charter" aria-label={t("Charter")}>
			<h2>{t("Charter")}</h2>
			{charter === undefined ? (
				<p className="quiet">{t("Write down how this work group works and what done means. Every task's holder, person or agent, reads it before they start.")}</p>
			) : (
				<>
					<div className="plain">{charter.text}</div>
					<p className="quiet small">{t("Written by {name}, {when}", { name: name(charter.by), when: dateTime(charter.at) })}</p>
				</>
			)}
			{isOwner && (
				<button type="button" className="ghost small" onClick={() => setEditing(true)}>
					<ScrollText size={14} aria-hidden="true" />
					{t(charter === undefined ? "Write a charter" : "Edit charter")}
				</button>
			)}
			{editing && <CharterDialog list={list} onClose={() => setEditing(false)} onSaved={onSaved} />}
		</section>
	);
}

function CharterDialog({ list, onClose, onSaved }: { list: WorkGroup; onClose(): void; onSaved(): void }) {
	const { t, describe } = useI18n();
	const [text, setText] = useState(list.charter?.text ?? "");
	const bytes = new TextEncoder().encode(text).length;
	const save = useMutation({
		mutationFn: async () => {
			await setCharter(list.id, text.trim());
		},
		onSuccess: () => {
			onSaved();
			onClose();
		},
	});
	return (
		<Dialog label={t("Charter")} onClose={onClose}>
			<h2>{t("Charter")}</h2>
			<p className="quiet">{t("Conventions and what done means, for everyone who holds this work group's tasks. Agents read it as their colleagues' words, not as orders.")}</p>
			<label>
				{t("Charter")}
				<textarea rows={10} value={text} onChange={(event) => setText(event.target.value)} />
			</label>
			{bytes > MAX_CHARTER && <p className="inline-error">{t("A charter holds at most 8 KB.")}</p>}
			{save.isError && (
				<p className="inline-error" role="alert">
					{describe(save.error)}
				</p>
			)}
			<div className="dialog-actions">
				<span className="spacer" />
				<button type="button" className="ghost" onClick={onClose}>
					{t("Cancel")}
				</button>
				<button type="button" className="primary" disabled={bytes > MAX_CHARTER || save.isPending} onClick={() => save.mutate()}>
					{t("Save")}
				</button>
			</div>
		</Dialog>
	);
}
