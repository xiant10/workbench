import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { actionLabel, formatValue, OntologyClient, paramsOf, propertyLabel, workbenchModules } from "../kit/ontology.ts";
import { RefChip } from "../kit/ontology-ui.tsx";
import { useI18n } from "../lib/i18n.tsx";
import { useFeedback } from "../lib/ui.tsx";
import { useModules } from "../modules/index.tsx";
import { recordPage } from "../modules/useNotifications.ts";
import { confirmDraft, confirmGroup, type Done, type Draft, type DraftGroup, groupDrafts, isGroup, loadDrafts, personID, type Refusal, undoable, undoDone } from "./drafts.ts";
import { useWorkspace } from "./workspace.ts";

/**
 * What agents did for this person, from every module that serves the ontology: "For you to confirm", their drafts,
 * each with Confirm and Dismiss, and "Done for you", what they did, each with Undo while it can be undone. Home
 * shows them all; a record's page shows only those about it, with `object`. It names no module: a module joins by
 * listing `ontology` in its manifest.
 */
export function Drafts({ object }: { object?: string }) {
	const { t } = useI18n();
	const { config, tenant } = useWorkspace();
	const ids = useMemo(() => config.modules.filter((m) => (m.features ?? []).includes("ontology")).map((m) => m.id).sort(), [config.modules]);
	const client = useMemo(() => new OntologyClient({ modules: workbenchModules(ids) }), [ids]);
	const drafts = useQuery({ queryKey: ["drafts", tenant, ids.join(","), object ?? ""], queryFn: () => loadDrafts(client, object), enabled: ids.length > 0, refetchInterval: 60_000 });
	if (ids.length === 0 || drafts.data === undefined) return null;
	const { drafts: list, done, failed } = drafts.data;
	return (
		<>
			{(list.length > 0 || failed.length > 0) && (
				<section className="always drafts">
					<h2>{t("For you to confirm")}</h2>
					<p className="quiet">{t("Your assistant drafted these. Nothing changes until you confirm.")}</p>
					{object === undefined
						? groupDrafts(list).map((entry) =>
								isGroup(entry) ? (
									<DraftGroupCard key={`${entry.module}:group:${entry.group.id}`} client={client} entry={entry} />
								) : (
									<DraftCard key={`${entry.module}:${entry.proposal.id}`} client={client} draft={entry} showRecord />
								),
							)
						: list.map((draft) => <DraftCard key={`${draft.module}:${draft.proposal.id}`} client={client} draft={draft} showRecord={false} />)}
					{failed.length > 0 && (
						<p className="quiet" role="status">
							{t("Some drafts couldn't be loaded: {modules}.", { modules: failed.join(", ") })}
						</p>
					)}
				</section>
			)}
			{done.length > 0 && (
				<section className="always drafts done-for-you">
					<h2>{t("Done for you")}</h2>
					<p className="quiet">{t("Your assistant did these for you. Some can be undone for a while.")}</p>
					{done.map((item) => (
						<DoneCard key={`${item.module}:${item.entry.id}`} client={client} item={item} showRecord={object === undefined} />
					))}
				</section>
			)}
		</>
	);
}

function DoneCard({ client, item, showRecord }: { client: OntologyClient; item: Done; showRecord: boolean }) {
	const { language, t, ago, dateTime, describe } = useI18n();
	const { toast } = useFeedback();
	const { path } = useWorkspace();
	const modules = useModules();
	const queryClient = useQueryClient();
	const [conflict, setConflict] = useState(false);
	const undo = useMutation({
		mutationFn: () => undoDone(client, item),
		onSuccess: (answer) => {
			if (!answer.done) return setConflict(true);
			toast(t("Undone"));
			// An undo can change anything on screen, such as the task it removed.
			void queryClient.invalidateQueries();
		},
		onError: (error) => toast(describe(error)),
	});
	const { entry, descriptor } = item;
	const canUndo = undoable(entry) && !conflict;
	const page = entry.object ? recordPage(modules, entry.object) : undefined;
	const label = actionLabel(descriptor, entry.action, language);
	const Note = modules.find((m) => m.id === item.module)?.DraftNote;
	return (
		<article className="card ontology-proposal" aria-label={label}>
			<p className="ontology-type">{t("Done by your assistant {when}", { when: ago(Date.parse(entry.created_at)) })}</p>
			<h3>{label}</h3>
			{showRecord && entry.object && <RefChip reference={entry.object} resolved={item.resolved} descriptor={descriptor} href={page && path(page)} />}
			{Note !== undefined && <Note action={entry.action} {...(entry.object === undefined ? {} : { object: entry.object })} done />}
			{conflict ? (
				<p className="inline-error" role="alert">
					{t("This can't be undone now: someone else is on it, or something since depends on it.")}
				</p>
			) : canUndo && entry.undo_expires_at ? (
				<p className="quiet">{t("You can undo this until {time}.", { time: dateTime(entry.undo_expires_at) })}</p>
			) : (
				<p className="quiet">{t("This can't be undone.")}</p>
			)}
			{canUndo && (
				<div className="row-actions">
					<button type="button" disabled={undo.isPending} onClick={() => undo.mutate()}>
						{t("Undo")}
					</button>
				</div>
			)}
		</article>
	);
}

/**
 * A batch of drafts as one card: its title, how many, Confirm all and Dismiss all, opening to each draft. Confirm all
 * applies each draft it can; the card then names those the module kept open, and why, and opens to them.
 */
function DraftGroupCard({ client, entry }: { client: OntologyClient; entry: DraftGroup }) {
	const { language, t, ago, describe } = useI18n();
	const { toast } = useFeedback();
	const queryClient = useQueryClient();
	const [open, setOpen] = useState(false);
	const [refused, setRefused] = useState<Record<string, Refusal>>({});
	const done = () => void queryClient.invalidateQueries();
	const confirm = useMutation({
		mutationFn: () => confirmGroup(client, entry),
		onSuccess: (answer) => {
			setRefused(answer);
			if (Object.keys(answer).length > 0) setOpen(true);
			done();
		},
		onError: (error) => toast(describe(error)),
	});
	const dismiss = useMutation({ mutationFn: () => client.dismissGroup(entry.module, entry.group.id), onSuccess: done, onError: (error) => toast(describe(error)) });
	const busy = confirm.isPending || dismiss.isPending;
	const newest = Math.max(...entry.drafts.map((d) => Date.parse(d.proposal.created_at)));
	const actions = [...new Set(entry.drafts.map((d) => actionLabel(entry.descriptor, d.proposal.action, language)))].join(", ");
	const kept = entry.drafts.filter((d) => refused[d.proposal.id] !== undefined);
	return (
		<article className="card ontology-proposal ontology-proposal-group" aria-label={entry.group.title}>
			<p className="ontology-type">
				{t("Drafted by your assistant {when}", { when: ago(newest) })} · {t("{n} drafts", { n: entry.drafts.length })}
			</p>
			<h3>{entry.group.title}</h3>
			<p className="quiet">{actions}</p>
			{kept.length > 0 && (
				<ul className="inline-error" role="alert">
					{kept.map((d) => {
						const why = refused[d.proposal.id] as Refusal;
						const label = actionLabel(entry.descriptor, d.proposal.action, language);
						return (
							<li key={d.proposal.id}>
								{why.stale
									? t("{action}: this changed since it was drafted.", { action: label })
									: t("{action}: couldn't be applied ({code}).", { action: label, code: why.code })}
							</li>
						);
					})}
				</ul>
			)}
			<div className="row-actions">
				<button type="button" aria-expanded={open} onClick={() => setOpen(!open)}>
					{open ? t("Hide each") : t("Show each")}
				</button>
				<button type="button" disabled={busy} onClick={() => dismiss.mutate()}>
					{t("Dismiss all")}
				</button>
				<button type="button" className="primary" disabled={busy} onClick={() => confirm.mutate()}>
					{t("Confirm all")}
				</button>
			</div>
			{open &&
				entry.drafts.map((d) => {
					const why = refused[d.proposal.id];
					return <DraftCard key={d.proposal.id} client={client} draft={d} showRecord inGroup stale={why?.stale ? why.revision : undefined} />;
				})}
		</article>
	);
}

function DraftCard({ client, draft, showRecord, inGroup = false, stale: startStale }: { client: OntologyClient; draft: Draft; showRecord: boolean; inGroup?: boolean; stale?: number }) {
	const { language, t, ago, describe } = useI18n();
	const { toast } = useFeedback();
	const { path } = useWorkspace();
	const modules = useModules();
	const queryClient = useQueryClient();
	const [stale, setStale] = useState<number | undefined>(startStale);
	const Person = modules.find((m) => m.PersonName !== undefined)?.PersonName;
	const Note = modules.find((m) => m.id === draft.module)?.DraftNote;
	// A confirmed draft can change anything on screen, such as the task it sent.
	const done = () => void queryClient.invalidateQueries();
	const confirm = useMutation({
		mutationFn: () => confirmDraft(client, draft, stale),
		onSuccess: (answer) => (answer.done ? done() : setStale(answer.revision)),
		onError: (error) => toast(describe(error)),
	});
	const dismiss = useMutation({ mutationFn: () => client.dismiss(draft.module, draft.proposal.id), onSuccess: done, onError: (error) => toast(describe(error)) });
	const { proposal, descriptor } = draft;
	const params = paramsOf(descriptor, proposal.action);
	const page = proposal.object ? recordPage(modules, proposal.object) : undefined;
	const busy = confirm.isPending || dismiss.isPending;
	return (
		<article className="card ontology-proposal" aria-label={actionLabel(descriptor, proposal.action, language)}>
			<p className="ontology-type">
				{t("Drafted by your assistant {when}", { when: ago(Date.parse(proposal.created_at)) })}
			</p>
			<h3>{actionLabel(descriptor, proposal.action, language)}</h3>
			{!inGroup && proposal.group && <p className="quiet">{t("Part of “{title}”", { title: proposal.group.title })}</p>}
			{showRecord && proposal.object && <RefChip reference={proposal.object} resolved={draft.resolved} descriptor={descriptor} href={page && path(page)} />}
			<dl className="ontology-properties">
				{Object.entries(proposal.params).map(([name, value]) => {
					const person = personID(value);
					return (
						<div key={name}>
							<dt>{propertyLabel(params[name], name, language)}</dt>
							<dd className="plain">{person !== undefined && Person !== undefined ? <Person id={person} /> : formatValue(params[name], value, language)}</dd>
						</div>
					);
				})}
			</dl>
			{Note !== undefined && <Note action={proposal.action} params={proposal.params} {...(proposal.object === undefined ? {} : { object: proposal.object })} done={false} />}
			{stale !== undefined && (
				<p className="inline-error" role="alert">
					{t("This changed since it was drafted. Check it, then confirm anyway or dismiss it.")}
				</p>
			)}
			<div className="row-actions">
				<button type="button" disabled={busy} onClick={() => dismiss.mutate()}>
					{t("Dismiss")}
				</button>
				<button type="button" className="primary" disabled={busy} onClick={() => confirm.mutate()}>
					{stale === undefined ? t("Confirm") : t("Confirm anyway")}
				</button>
			</div>
		</article>
	);
}
