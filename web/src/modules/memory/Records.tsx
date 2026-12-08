import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Pin, Plus } from "lucide-react";
import { type FormEvent, type ReactNode, useState } from "react";
import { Link } from "react-router-dom";
import { ApiError } from "../../lib/api.ts";
import { useI18n } from "../../lib/i18n.tsx";
import { useFeedback } from "../../lib/ui.tsx";
import { useWorkspace } from "../../shell/workspace.ts";
import { useModules } from "../index.tsx";
import { act, addRecord, changeRecord, type Kind, KINDS, type MemoryRecord, type NewRecord, type Verb } from "./api.ts";
import "./memory.css";

/** Kinds and verbs as people read them. API values stay as they are. */
const LABELS: Record<string, string> = {
	preference: "Preference",
	fact: "Fact",
	convention: "Convention",
	decision: "Decision",
	term: "Term",
	forget: "Forget",
	retire: "Retire",
	restore: "Restore",
	accept: "Accept",
	reject: "Reject",
	withdraw: "Withdraw",
};

export function useKindLabel() {
	const { t } = useI18n();
	return (kind: string) => t(LABELS[kind] ?? kind);
}

/** A person's or agent's name from the first module with a directory, or the ID. */
export function Who({ id }: { id: string }) {
	const Person = useModules().find((module) => module.PersonName !== undefined)?.PersonName;
	return Person === undefined ? <>{id}</> : <Person id={id} />;
}

/** Everything that changes a record refreshes every memory list on screen, and Home's count. */
export function useMemoryChange() {
	const client = useQueryClient();
	const { toast } = useFeedback();
	const { t, describe } = useI18n();
	const refresh = () => void client.invalidateQueries({ queryKey: ["memory"] });
	const failed = (error: Error) => {
		if (error instanceof ApiError && error.code === "limit_reached") toast(t("This memory is full. Remove or retire something first."));
		else if (error instanceof ApiError && error.code === "looks_like_secret") toast(t("That looks like a password or key, which memory never keeps."));
		else toast(describe(error));
	};
	return { refresh, failed };
}

/** What a row offers, by verb; the list decides, from who's looking. */
export type RowActions = { edit?: boolean; verbs: Verb[] };

/** One record: its kind, text, pin and expiry, who added and reviewed it, and where it came from. */
export function RecordRow({ record, actions, source, children }: { record: MemoryRecord; actions: RowActions; source?: string; children?: ReactNode }) {
	const { t, ago, day } = useI18n();
	const { path } = useWorkspace();
	const { confirm } = useFeedback();
	const kindLabel = useKindLabel();
	const { refresh, failed } = useMemoryChange();
	const [editing, setEditing] = useState(false);
	const run = useMutation({ mutationFn: (verb: Verb) => act(record.id, verb), onSuccess: refresh, onError: failed });
	const pin = useMutation({ mutationFn: () => changeRecord(record.id, { revision: record.revision, pinned: !record.pinned }), onSuccess: refresh, onError: failed });
	const ask = async (verb: Verb) => {
		if (verb === "forget" && !(await confirm({ title: t("Forget this?"), body: t("Its text is erased within a day."), action: t("Forget"), danger: true }))) return;
		run.mutate(verb);
	};
	if (editing) return <RecordForm record={record} onDone={() => setEditing(false)} />;
	const busy = run.isPending || pin.isPending;
	return (
		<li className="row memory-record" aria-label={record.text} data-testid={`memory-${record.id}`}>
			<div className="row-main">
				<p className="memory-text">
					{record.pinned && <Pin size={13} className="memory-pin" aria-label={t("Pinned")} />}
					{record.text}
				</p>
				<span className="quiet">
					<span className="pill">{kindLabel(record.kind)}</span>{" "}
					{record.author_kind === "agent" || record.reviewed_by !== undefined ? (
						<>
							{t("Added by")} <Who id={record.author} />
						</>
					) : null}
					{record.reviewed_by !== undefined && record.state === "active" && (
						<>
							{" · "}
							{t("Accepted by")} <Who id={record.reviewed_by} />
						</>
					)}
					{" · "}
					{ago(Date.parse(record.created_at))}
					{record.source === "conversation" && (
						<>
							{" · "}
							{source !== undefined ? <Link to={path(`c/${source}`)}>{t("From a conversation")}</Link> : t("From a conversation")}
						</>
					)}
					{record.source === "settings" && ` · ${t("Added by hand")}`}
					{record.source === "shared" && ` · ${t("Shared from another memory")}`}
					{record.expires_at !== undefined && ` · ${record.expired ? t("Expired") : t("Until {day}", { day: day(record.expires_at) })}`}
				</span>
				{children}
			</div>
			<div className="row-actions">
				{actions.edit && (
					<>
						<button type="button" className="ghost small" disabled={busy} onClick={() => pin.mutate()}>
							{record.pinned ? t("Unpin") : t("Pin")}
						</button>
						<button type="button" className="ghost small" disabled={busy} onClick={() => setEditing(true)}>
							{t("Edit")}
						</button>
					</>
				)}
				{actions.verbs.map((verb) => (
					<button key={verb} type="button" className={verb === "accept" ? "primary small" : "ghost small"} disabled={busy} onClick={() => void ask(verb)}>
						{t(LABELS[verb] ?? verb)}
					</button>
				))}
			</div>
		</li>
	);
}

/** Adding a record to a scope, or editing one: text, kind, pin and expiry. */
export function RecordForm({ record, add, onDone, defaultKind = "fact" }: { record?: MemoryRecord; add?: Omit<NewRecord, "text">; onDone?(): void; defaultKind?: Kind }) {
	const { t } = useI18n();
	const kindLabel = useKindLabel();
	const { refresh, failed } = useMemoryChange();
	const { toast } = useFeedback();
	const [text, setText] = useState(record?.text ?? "");
	const [kind, setKind] = useState<Kind>(record?.kind ?? defaultKind);
	const [pinned, setPinned] = useState(record?.pinned ?? false);
	const [expires, setExpires] = useState(record?.expires_at?.slice(0, 10) ?? "");
	const expiresAt = expires === "" ? undefined : new Date(`${expires}T23:59:59`).toISOString();
	const save = useMutation({
		mutationFn: () =>
			record === undefined
				? addRecord({ ...(add as Omit<NewRecord, "text">), text: text.trim(), kind, pinned, ...(expiresAt === undefined ? {} : { expires_at: expiresAt }) })
				: changeRecord(record.id, { revision: record.revision, text: text.trim(), kind, pinned, expires_at: expiresAt ?? null }),
		onSuccess: (saved) => {
			refresh();
			if (record === undefined && saved?.state === "suggested") toast(t("Sent as a suggestion for review"));
			setText("");
			onDone?.();
		},
		onError: (error: Error) => {
			if (error instanceof ApiError && error.code === "stale_revision") {
				toast(t("Someone else changed this. Reload and try again."));
				refresh();
			} else failed(error);
		},
	});
	const submit = (event: FormEvent) => {
		event.preventDefault();
		if (text.trim() !== "" && !save.isPending) save.mutate();
	};
	const Wrap = record === undefined ? "div" : "li";
	return (
		<Wrap className={record === undefined ? "memory-form" : "row memory-form"}>
			<form onSubmit={submit}>
				<textarea value={text} maxLength={500} rows={2} aria-label={t("What to remember")} placeholder={t("What to remember")} onChange={(event) => setText(event.target.value)} />
				<div className="memory-form-row">
					<select aria-label={t("Kind")} value={kind} onChange={(event) => setKind(event.target.value as Kind)}>
						{KINDS.map((each) => (
							<option key={each} value={each}>
								{kindLabel(each)}
							</option>
						))}
					</select>
					<label className="memory-check">
						<input type="checkbox" checked={pinned} onChange={(event) => setPinned(event.target.checked)} />
						{t("Pinned")}
					</label>
					<label className="memory-check">
						{t("Until")}
						<input type="date" aria-label={t("Until")} value={expires} onChange={(event) => setExpires(event.target.value)} />
					</label>
					<span className="spacer" />
					{onDone !== undefined && record !== undefined && (
						<button type="button" className="ghost small" onClick={onDone}>
							{t("Cancel")}
						</button>
					)}
					<button type="submit" className="primary small" disabled={text.trim() === "" || save.isPending}>
						{record === undefined ? <Plus size={14} aria-hidden="true" /> : null}
						{record === undefined ? t("Add") : t("Save")}
					</button>
				</div>
			</form>
		</Wrap>
	);
}

/** A kind filter for a list. */
export function KindFilter({ value, onChange }: { value: Kind | ""; onChange(kind: Kind | ""): void }) {
	const { t } = useI18n();
	const kindLabel = useKindLabel();
	return (
		<select className="compact" aria-label={t("Kind")} value={value} onChange={(event) => onChange(event.target.value as Kind | "")}>
			<option value="">{t("All kinds")}</option>
			{KINDS.map((each) => (
				<option key={each} value={each}>
					{kindLabel(each)}
				</option>
			))}
		</select>
	);
}
