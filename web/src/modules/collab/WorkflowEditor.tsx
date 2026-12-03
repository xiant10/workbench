import { useMutation } from "@tanstack/react-query";
import { AlertCircle, ArrowLeft, ArrowRight, Bot, Plus, Route, Settings2, Trash2, X } from "lucide-react";
import { useMemo, useState } from "react";
import { useI18n } from "../../lib/i18n.tsx";
import { Avatar, Dialog, Menu, useFeedback } from "../../lib/ui.tsx";
import { useWorkspace } from "../../shell/workspace.ts";
import { removeWorkflow, setWorkflow, type Stage, type Way, type WorkGroup } from "./api.ts";
import { waysOf } from "./layout.ts";
import { draftOutputs, keyOf, MAX_OUTPUTS, type OutputDraft, type OutputKind, toStageOutputs } from "./outputs.ts";
import { useNoRunner } from "./runners.tsx";
import { usePeople } from "./usePeople.ts";
import { FlowDiagram, flowOfDrafts } from "./WorkflowFlow.tsx";

/** Whether a person who is a plain member must agree before moves give them tasks: owners and agents needn't. */
export const mustAgree = (list: WorkGroup, user: string) => {
	const member = list.members?.find((each) => each.user_id === user);
	return member !== undefined && member.role === "member" && !user.startsWith("acc_") && member.holds !== true;
};

type Draft = { id: string; name: string; holders: string[]; on_changes: string; guide: string; skip_when: string; next: Way[]; outputs: OutputDraft[] };

const MAX_HOLDERS = 8;
const MAX_WAYS = 4;
const newKey = () => `new_${crypto.randomUUID().replaceAll("-", "").slice(0, 8)}`;

/** A new stage is named here, as collab takes any stg_ ID, so a later new stage can already go back to it. */
const draftOf = (stage: Partial<Stage>): Draft => ({
	id: stage.id ?? `stg_${crypto.randomUUID().replaceAll("-", "")}`,
	name: stage.name ?? "",
	holders: stage.holders ?? (stage.holder === undefined || stage.holder === "" ? [] : [stage.holder]),
	on_changes: stage.on_changes ?? "",
	guide: stage.guide ?? "",
	skip_when: stage.skip_when ?? "",
	next: stage.next ?? [],
	outputs: draftOutputs(stage.outputs),
});

const output = (title: string, kind: OutputKind, required: boolean, options = ""): OutputDraft => ({ key: newKey(), title, kind, options, required });

/** A new output's key comes from its title when saved; a saved one keeps its key, which passes already hold. */
const keyed = (outputs: OutputDraft[]): OutputDraft[] => {
	const taken: string[] = outputs.filter((each) => !each.key.startsWith("new_")).map((each) => each.key);
	return outputs.map((each) => {
		if (!each.key.startsWith("new_")) return each;
		const key = keyOf(each.title, taken);
		taken.push(key);
		return { ...each, key };
	});
};

const KINDS: { kind: OutputKind; label: string }[] = [
	{ kind: "string", label: "Text" },
	{ kind: "choice", label: "One of" },
	{ kind: "number", label: "Number" },
	{ kind: "boolean", label: "Yes or no" },
	{ kind: "link", label: "Link" },
];

/**
 * The workflow editor: the flow on a canvas above, where a stage is picked, dragged to a new place or added between two,
 * and the picked stage's settings below. The start holds the workflow's own settings.
 */
export function WorkflowEditor({ list, onClose, onSaved }: { list: WorkGroup; onClose(): void; onSaved(): void }) {
	const { t, describe } = useI18n();
	const { confirm } = useFeedback();
	const { me } = useWorkspace();
	const noRunner = useNoRunner();
	const members = list.members ?? [];
	const agents = members.filter((member) => member.user_id.startsWith("acc_"));
	const owners = members.filter((member) => !member.user_id.startsWith("acc_") && member.role === "owner");
	const current = list.workflow;
	const [stages, setStages] = useState<Draft[]>(() => (current?.stages ?? []).map(draftOf));
	const [rounds, setRounds] = useState(current?.rounds ?? 3);
	const [lead, setLead] = useState(current?.lead ?? (owners.some((owner) => owner.user_id === me.user_id) ? me.user_id : (owners[0]?.user_id ?? "")));
	// A list with a route rarely wants tasks claimed outside it, so a new workflow starts each new task.
	const [autoStart, setAutoStart] = useState(current?.auto_start ?? true);
	const [selected, setSelected] = useState<string>(() => stages[0]?.id ?? "settings");
	const [initial] = useState(() => JSON.stringify({ stages, rounds, lead, autoStart }));
	const dirty = JSON.stringify({ stages, rounds, lead, autoStart }) !== initial;

	const change = (id: string, patch: Partial<Draft>) => setStages((all) => all.map((stage) => (stage.id === id ? { ...stage, ...patch } : stage)));
	// A way back must point to a stage before, so a new order drops any that no longer does; and nothing passes over the first stage.
	const tidy = (next: Draft[]) =>
		next.map((stage, index) => ({
			...stage,
			on_changes: stage.on_changes !== "" && !next.slice(0, index).some((earlier) => earlier.id === stage.on_changes) ? "" : stage.on_changes,
			skip_when: index === 0 ? "" : stage.skip_when,
		}));
	const move = (from: number, to: number) => {
		if (to < 0 || to >= stages.length) return;
		const next = [...stages];
		const [moved] = next.splice(from, 1);
		next.splice(to, 0, moved as Draft);
		setStages(tidy(next));
	};
	const insert = (at: number) => {
		const stage = draftOf({});
		const next = [...stages];
		next.splice(at, 0, stage);
		setStages(tidy(next));
		setSelected(stage.id);
	};
	const remove = (id: string) => {
		const index = stages.findIndex((stage) => stage.id === id);
		const next = stages
			.filter((stage) => stage.id !== id)
			.map((stage) => ({ ...stage, on_changes: stage.on_changes === id ? "" : stage.on_changes, next: stage.next.filter((way) => way.stage !== id) }));
		setStages(tidy(next));
		setSelected(next[Math.max(0, index - 1)]?.id ?? "settings");
	};

	const templates = [
		{
			id: "delivery",
			title: t("Build, review, test, approve"),
			about: t("For software: agents build, review and test, and the lead approves. Each stage says what it hands on."),
			make: () => {
				const build = { ...draftOf({ name: t("Build"), holder: agents[0]?.user_id ?? me.user_id, guide: t("Make the change with tests, and open a pull request on the item's branch.") }), outputs: [output(t("Pull request"), "link", true), output(t("Tests"), "choice", true, "passed, failed")] };
				const review = { ...draftOf({ name: t("Review"), holder: agents[1]?.user_id ?? agents[0]?.user_id ?? me.user_id, guide: t("Review the pull request. Pass with your findings, or send it back with what to fix.") }), on_changes: build.id, outputs: [output(t("Findings"), "string", true)] };
				const test = { ...draftOf({ name: t("Test"), holder: agents[2]?.user_id ?? agents[1]?.user_id ?? me.user_id, guide: t("Run the full and end-to-end tests on the branch.") }), on_changes: build.id, skip_when: t("Only docs changed"), outputs: [output(t("Test result"), "choice", true, "passed, failed"), output(t("Summary"), "string", false)] };
				const approve = draftOf({ name: t("Approve"), holder: lead || me.user_id, guide: t("Check what each stage handed on, then merge the pull request and pass.") });
				return [build, review, test, approve];
			},
		},
		{
			id: "approval",
			title: t("Do, then approve"),
			about: t("One person or agent does the work, and the lead approves it or sends it back."),
			make: () => {
				const work = draftOf({ name: t("Do"), holder: agents[0]?.user_id ?? me.user_id });
				return [work, { ...draftOf({ name: t("Approve"), holder: lead || me.user_id }), on_changes: work.id }];
			},
		},
		{ id: "blank", title: t("Start blank"), about: t("One empty stage to build from."), make: () => [draftOf({})] },
	];
	const applyTemplate = (make: () => Draft[]) => {
		const made = make();
		setStages(made);
		setSelected(made[0]?.id ?? "settings");
	};

	const problems = useMemo(() => {
		const found: Record<string, string[]> = {};
		for (const stage of stages) {
			const own: string[] = [];
			if (stage.name.trim() === "") own.push(t("Give it a name"));
			if (stage.holders.length === 0) own.push(t("Choose who holds it"));
			for (const each of stage.outputs) if (each.kind === "choice" && each.title.trim() !== "" && each.options.split(/[,，]/).every((option) => option.trim() === "")) own.push(t("{output} needs its values", { output: each.title.trim() }));
			if (own.length > 0) found[stage.id] = own;
		}
		// The ways collab refuses: each to a later stage, a when on each of several, none after the last, and every stage reached.
		const reached = new Set<string>(stages[0] === undefined ? [] : [stages[0].id]);
		stages.forEach((stage, index) => {
			const own: string[] = [];
			if (index === stages.length - 1 && stage.next.length > 0) own.push(t("The last stage goes on to done"));
			if (stage.next.some((way) => stages.findIndex((other) => other.id === way.stage) <= index)) own.push(t("A way goes only to a later stage"));
			if (stage.next.length > 1 && stage.next.some((way) => (way.when ?? "").trim() === "")) own.push(t("Say when to take each way"));
			if (new Set(stage.next.map((way) => way.stage)).size < stage.next.length) own.push(t("Two ways go to the same stage"));
			if (!reached.has(stage.id)) own.push(t("Nothing passes to this stage"));
			else for (const way of waysOf(stages, index)) reached.add(way.stage);
			if (own.length > 0) found[stage.id] = [...(found[stage.id] ?? []), ...own];
		});
		if (lead === "") found.settings = [t("Choose a lead")];
		return found;
	}, [stages, lead, t]);
	const attention = Object.values(problems).flat().length;

	const save = useMutation({
		mutationFn: () =>
			setWorkflow(list.id, {
				rounds,
				lead,
				auto_start: autoStart,
				stages: stages.map((stage) => {
					const outputs = toStageOutputs(keyed(stage.outputs));
					return {
						id: stage.id,
						name: stage.name.trim(),
						holders: stage.holders,
						...(stage.on_changes === "" ? {} : { on_changes: stage.on_changes }),
						...(stage.guide.trim() === "" ? {} : { guide: stage.guide.trim() }),
						...(stage.skip_when.trim() === "" ? {} : { skip_when: stage.skip_when.trim() }),
						...(stage.next.length === 0 ? {} : { next: stage.next.map((way) => ({ stage: way.stage, ...((way.when ?? "").trim() === "" ? {} : { when: (way.when ?? "").trim() }) })) }),
						...(outputs === undefined ? {} : { outputs }),
					};
				}),
			}),
		onSuccess: () => {
			onSaved();
			onClose();
		},
	});
	const end = useMutation({
		mutationFn: () => removeWorkflow(list.id),
		onSuccess: () => {
			onSaved();
			onClose();
		},
	});
	const askRemove = async () => {
		if (await confirm({ title: t("Remove this workflow?"), body: t("Its tasks stay with whoever holds them now."), action: t("Remove"), danger: true })) end.mutate();
	};
	const askClose = async () => {
		if (!dirty || (await confirm({ title: t("Discard your changes?"), body: t("The workflow stays as it was."), action: t("Discard"), danger: true }))) onClose();
	};
	const error = save.error ?? end.error;
	const index = stages.findIndex((stage) => stage.id === selected);
	const stage = stages[index];

	return (
		<Dialog label={t("Workflow")} onClose={() => void askClose()} className="dialog wf-editor">
			<header className="wf-head">
				<h2>
					<Route size={17} aria-hidden="true" />
					{t("Workflow")}
				</h2>
				<span className="quiet">{list.name}</span>
				<span className="spacer" />
				{stages.length > 0 && attention > 0 && (
					<button type="button" className="wf-attention" onClick={() => setSelected(Object.keys(problems)[0] ?? "settings")}>
						<AlertCircle size={13} aria-hidden="true" />
						{t("{n} to fix before saving", { n: attention })}
					</button>
				)}
				<button type="button" className="icon-button" aria-label={t("Close")} onClick={() => void askClose()}>
					<X size={16} aria-hidden="true" />
				</button>
			</header>
			{stages.length === 0 ? (
				<div className="wf-panel">
					<div className="wf-start">
						<h3>{t("Give this work group's tasks a route")}</h3>
						<p className="quiet">{t("Each stage's holder passes a task on, or sends it back with what to fix. Start from a common shape and change anything.")}</p>
						<div className="wf-templates">
							{templates.map((template) => {
								const route = template.make();
								return (
									<button key={template.id} type="button" className="wf-template" onClick={() => applyTemplate(template.make)}>
										<strong>{template.title}</strong>
										<span>{template.about}</span>
										{template.id !== "blank" && (
											<span className="wf-template-route" aria-hidden="true">
												{route.map((each, i) => (
													<b key={i}>{each.name}</b>
												))}
											</span>
										)}
									</button>
								);
							})}
						</div>
					</div>
				</div>
			) : (
				<>
					<div className="wf-canvas">
						<FlowDiagram stages={flowOfDrafts(stages)} autoStart={autoStart} noRunner={noRunner} edit={{ selected, onSelect: setSelected, onInsert: insert, onMove: (from, to) => { move(from, to); }, problems }} />
						<p className="wf-hint">{t("Click a stage to change it. Drag stages to reorder them, or use + between two to add one.")}</p>
					</div>
					<div className="wf-panel">
						{stage === undefined ? (
							<Settings list={list} lead={lead} setLead={setLead} rounds={rounds} setRounds={setRounds} autoStart={autoStart} setAutoStart={setAutoStart} first={stages[0]?.name.trim() ?? ""} />
						) : (
							<StagePanel
								list={list}
								stage={stage}
								index={index}
								earlier={stages.slice(0, index)}
								later={stages.slice(index + 1)}
								count={stages.length}
								problems={problems[stage.id] ?? []}
								onChange={(patch) => change(stage.id, patch)}
								onMove={(to) => move(index, to)}
								onRemove={() => remove(stage.id)}
							/>
						)}
						{error !== undefined && error !== null && <p className="inline-error" role="alert">{describe(error)}</p>}
					</div>
				</>
			)}
			<footer className="wf-foot">
				{current !== undefined && (
					<button type="button" className="ghost danger-text" disabled={end.isPending} onClick={() => void askRemove()}>
						{t("Remove workflow")}
					</button>
				)}
				<span className="spacer" />
				<button type="button" className="ghost" onClick={() => void askClose()}>
					{t("Cancel")}
				</button>
				<button type="button" className="primary" disabled={stages.length === 0 || attention > 0 || save.isPending} onClick={() => save.mutate()}>
					{t("Save")}
				</button>
			</footer>
		</Dialog>
	);
}

function Settings(props: { list: WorkGroup; lead: string; setLead(lead: string): void; rounds: number; setRounds(rounds: number): void; autoStart: boolean; setAutoStart(on: boolean): void; first: string }) {
	const { t } = useI18n();
	const { name } = usePeople();
	const owners = (props.list.members ?? []).filter((member) => !member.user_id.startsWith("acc_") && member.role === "owner");
	return (
		<>
			<div className="wf-panel-head">
				<Settings2 size={16} aria-hidden="true" />
				<h3>{t("Workflow settings")}</h3>
			</div>
			<div className="wf-panel-grid">
				<section className="wf-section">
					<h4>{t("Start and escalation")}</h4>
					<label className="with-label">
						<input type="checkbox" checked={props.autoStart} onChange={(event) => props.setAutoStart(event.target.checked)} />
						<span>{t("Start each new task on this work group at {stage}", { stage: props.first || t("the first stage") })}</span>
					</label>
					<label>
						{t("Lead")}
						<select value={props.lead} onChange={(event) => props.setLead(event.target.value)}>
							{props.lead === "" && <option value="">{t("Choose…")}</option>}
							{owners.map((owner) => (
								<option key={owner.user_id} value={owner.user_id}>
									{name(owner.user_id)}
								</option>
							))}
						</select>
					</label>
					<label>
						{t("Times a task may go back")}
						<input type="number" min={1} max={20} value={props.rounds} onChange={(event) => props.setRounds(Math.min(20, Math.max(1, Number(event.target.value) || 1)))} />
					</label>
					<p className="wf-help">{t("After that, or when a stage's holder has left the work group, the task goes to the lead. A task leaves the workflow when someone sends it outside it; a work group owner can put it back at any stage.")}</p>
				</section>
				<section className="wf-section">
					<h4>{t("How it works")}</h4>
					<ul className="wf-rules">
						<li>{t("Each stage's holder passes a task to the next stage, or sends it back to an earlier one with what to fix. Holders are this work group's members; an agent teammate must take work from this work group.")}</li>
						<li>{t("A stage with several holders gives each task to the one that had it before, or else to the one with the fewest open tasks on this work group.")}</li>
						<li>{t("A member who isn't an owner is asked to agree before tasks come to them, as only a manager gives work without asking. Until they do, their tasks go to the lead.")}</li>
					</ul>
				</section>
			</div>
		</>
	);
}

function StagePanel({ list, stage, index, earlier, later, count, problems, onChange, onMove, onRemove }: { list: WorkGroup; stage: Draft; index: number; earlier: Draft[]; later: Draft[]; count: number; problems: string[]; onChange(patch: Partial<Draft>): void; onMove(to: number): void; onRemove(): void }) {
	const { t } = useI18n();
	const label = stage.name.trim() || t("Stage {n}", { n: index + 1 });
	return (
		<>
			<div className="wf-panel-head">
				<span className="flow-index" aria-hidden="true">
					{index + 1}
				</span>
				<h3>{label}</h3>
				<span className="quiet small">{t("Stage {n} of {count}", { n: index + 1, count })}</span>
				<span className="spacer" />
				<button type="button" className="icon-button" aria-label={t("Move {name} earlier", { name: label })} disabled={index === 0} onClick={() => onMove(index - 1)}>
					<ArrowLeft size={15} aria-hidden="true" />
				</button>
				<button type="button" className="icon-button" aria-label={t("Move {name} later", { name: label })} disabled={index === count - 1} onClick={() => onMove(index + 1)}>
					<ArrowRight size={15} aria-hidden="true" />
				</button>
				<button type="button" className="ghost small danger-text" onClick={onRemove}>
					<Trash2 size={14} aria-hidden="true" />
					{t("Remove {name}", { name: label })}
				</button>
			</div>
			{problems.length > 0 && (
				<p className="inline-error" role="status">
					{problems.join(". ")}
				</p>
			)}
			<div className="wf-panel-grid">
				<section className="wf-section">
					<h4>{t("Who does it")}</h4>
					<label>
						{t("Name")}
						<input value={stage.name} maxLength={60} placeholder={t("Name, such as Review")} aria-label={t("Name of stage {n}", { n: index + 1 })} onChange={(event) => onChange({ name: event.target.value })} />
					</label>
					<Holders list={list} stage={stage} label={label} onChange={(holders) => onChange({ holders })} />
					<label>
						{t("Guide for the holder")}
						<textarea rows={3} value={stage.guide} maxLength={2000} placeholder={t("Optional, such as: run make e2e on the branch")} onChange={(event) => onChange({ guide: event.target.value })} />
					</label>
				</section>
				<section className="wf-section">
					<h4>{t("What it hands on")}</h4>
					<OutputsEditor stage={stage} label={label} onChange={(outputs) => onChange({ outputs })} />
					<label>
						{t("Changes go back to")}
						<select value={stage.on_changes} disabled={index === 0} onChange={(event) => onChange({ on_changes: event.target.value })}>
							<option value="">{t("None: it only passes")}</option>
							{earlier.map((each, at) => (
								<option key={each.id} value={each.id}>
									{each.name || t("Stage {n}", { n: at + 1 })}
								</option>
							))}
						</select>
					</label>
					{(later.length > 0 || stage.next.length > 0) && <GoesOnTo stage={stage} index={index} later={later} label={label} onChange={(next) => onChange({ next })} />}
					{index > 0 && (
						<label>
							{t("May be skipped when")}
							<input value={stage.skip_when} maxLength={300} placeholder={t("Optional, such as: only docs changed")} onChange={(event) => onChange({ skip_when: event.target.value })} />
						</label>
					)}
				</section>
			</div>
		</>
	);
}

/** Where a stage goes on to: the next stage by default, or ways, each to a later stage with when its holder takes it. */
function GoesOnTo({ stage, index, later, label, onChange }: { stage: Draft; index: number; later: Draft[]; label: string; onChange(next: Way[]): void }) {
	const { t } = useI18n();
	const name = (each: Draft) => each.name.trim() || t("Stage {n}", { n: index + 2 + later.indexOf(each) });
	const set = (at: number, patch: Partial<Way>) => onChange(stage.next.map((way, i) => (i === at ? { ...way, ...patch } : way)));
	const unused = () => later.find((each) => !stage.next.some((way) => way.stage === each.id))?.id ?? later[0]?.id ?? "";
	return (
		<div className="wf-section-field">
			<label>
				{t("Goes on to")}
				<select value={stage.next.length === 0 ? "next" : "ways"} aria-label={t("Where {stage} goes on to", { stage: label })} onChange={(event) => onChange(event.target.value === "next" ? [] : [{ stage: later[0]?.id ?? "", when: "" }])}>
					<option value="next">{later[0] === undefined ? t("Done") : t("The next stage: {stage}", { stage: name(later[0]) })}</option>
					<option value="ways">{t("Ways I choose")}</option>
				</select>
			</label>
			{stage.next.length > 0 && (
				<div className="wf-ways">
					{stage.next.map((way, at) => (
						<div key={at} className="wf-way">
							<select value={way.stage} aria-label={t("Way {n} of {stage}", { n: at + 1, stage: label })} onChange={(event) => set(at, { stage: event.target.value })}>
								{!later.some((each) => each.id === way.stage) && <option value={way.stage}>{t("Choose…")}</option>}
								{later.map((each) => (
									<option key={each.id} value={each.id}>
										{name(each)}
									</option>
								))}
							</select>
							<input value={way.when ?? ""} maxLength={300} aria-label={t("When to take way {n} of {stage}", { n: at + 1, stage: label })} placeholder={stage.next.length > 1 ? t("When, such as: it's a bug") : t("When (optional)")} onChange={(event) => set(at, { when: event.target.value })} />
							<button type="button" className="icon-button" aria-label={t("Remove way {n} of {stage}", { n: at + 1, stage: label })} onClick={() => onChange(stage.next.filter((_, i) => i !== at))}>
								<X size={14} aria-hidden="true" />
							</button>
						</div>
					))}
					{stage.next.length < Math.min(MAX_WAYS, later.length) && (
						<button type="button" className="ghost small" style={{ alignSelf: "flex-start" }} onClick={() => onChange([...stage.next, { stage: unused(), when: "" }])}>
							<Plus size={14} aria-hidden="true" />
							{t("Add another way")}
						</button>
					)}
					<p className="wf-help">{t("Its holder picks the way whose when holds. Ways meet again at any stage more than one goes on to.")}</p>
				</div>
			)}
		</div>
	);
}

/** A stage's holders as chips, and the list's other members to add. */
function Holders({ list, stage, label, onChange }: { list: WorkGroup; stage: Draft; label: string; onChange(holders: string[]): void }) {
	const { t } = useI18n();
	const { name } = usePeople();
	const members = list.members ?? [];
	const others = members.filter((member) => !stage.holders.includes(member.user_id));
	return (
		<div className="wf-section-field">
			<span className="wf-field-label">{t("Held by")}</span>
			<div className="wf-holders">
				{stage.holders.map((holder) => (
					<span key={holder} className="wf-holder">
						<Avatar name={name(holder)} size={22} />
						{name(holder)}
						{holder.startsWith("acc_") && <Bot size={13} className="quiet" aria-label={t("Agent")} />}
						{mustAgree(list, holder) && (
							<span className="wf-tag warn" title={t("A member who isn't an owner is asked to agree before tasks come to them, as only a manager gives work without asking. Until they do, their tasks go to the lead.")}>
								{t("Asks first")}
							</span>
						)}
						<button type="button" className="icon-button" aria-label={t("Remove {name} from {stage}", { name: name(holder), stage: label })} onClick={() => onChange(stage.holders.filter((each) => each !== holder))}>
							<X size={12} aria-hidden="true" />
						</button>
					</span>
				))}
				{others.length > 0 && stage.holders.length < MAX_HOLDERS && (
					<Menu
						label={t("Add a holder to {stage}", { stage: label })}
						triggerClass="ghost small"
						panelClass="wf-menu"
						trigger={
							<>
								<Plus size={14} aria-hidden="true" />
								{stage.holders.length === 0 ? t("Choose a holder") : t("Add a holder")}
							</>
						}
					>
						{(close) =>
							others.map((member) => (
								<button
									key={member.user_id}
									type="button"
									onClick={() => {
										onChange([...stage.holders, member.user_id]);
										close();
									}}
								>
									<Avatar name={name(member.user_id)} size={22} />
									{name(member.user_id)}
									{member.user_id.startsWith("acc_") ? <span className="wf-tag">{t("Agent")}</span> : mustAgree(list, member.user_id) ? <span className="wf-tag warn">{t("Asks first")}</span> : member.role === "owner" ? <span className="wf-tag">{t("Owner")}</span> : null}
								</button>
							))
						}
					</Menu>
				)}
			</div>
			{stage.holders.length > 1 && <p className="wf-help">{t("A stage with several holders gives each task to the one that had it before, or else to the one with the fewest open tasks on this work group.")}</p>}
		</div>
	);
}

/** A stage's outputs: a title, a kind and whether a pass must fill it. */
function OutputsEditor({ stage, label, onChange }: { stage: Draft; label: string; onChange(outputs: OutputDraft[]): void }) {
	const { t } = useI18n();
	const set = (at: number, patch: Partial<OutputDraft>) => onChange(stage.outputs.map((each, i) => (i === at ? { ...each, ...patch } : each)));
	return (
		<div className="wf-outputs">
			{stage.outputs.length === 0 && <p className="wf-empty-outputs">{t("Nothing yet: the holder passes with a note. Add an output, such as a pull request link, to have every pass fill it in.")}</p>}
			{stage.outputs.map((each, at) => (
				<div key={each.key} className="wf-output">
					<input value={each.title} maxLength={100} aria-label={t("Output {n} of {stage}", { n: at + 1, stage: label })} placeholder={t("Title, such as Pull request")} onChange={(event) => set(at, { title: event.target.value })} />
					<select value={each.kind} aria-label={t("Kind of output {n} of {stage}", { n: at + 1, stage: label })} onChange={(event) => set(at, { kind: event.target.value as OutputKind })}>
						{KINDS.map((kind) => (
							<option key={kind.kind} value={kind.kind}>
								{t(kind.label)}
							</option>
						))}
					</select>
					<label className="with-label">
						<input type="checkbox" checked={each.required} onChange={(event) => set(at, { required: event.target.checked })} />
						<span>{t("Required")}</span>
					</label>
					<button type="button" className="icon-button" aria-label={t("Remove output {n} of {stage}", { n: at + 1, stage: label })} onClick={() => onChange(stage.outputs.filter((_, i) => i !== at))}>
						<X size={14} aria-hidden="true" />
					</button>
					{each.kind === "choice" && (
						<input className="wf-output-values" value={each.options} placeholder={t("Values, such as passed, failed")} aria-label={t("Values of output {n} of {stage}", { n: at + 1, stage: label })} onChange={(event) => set(at, { options: event.target.value })} />
					)}
				</div>
			))}
			{stage.outputs.length < MAX_OUTPUTS && (
				<button type="button" className="ghost small" style={{ alignSelf: "flex-start" }} onClick={() => onChange([...stage.outputs, output("", "string", true)])}>
					<Plus size={14} aria-hidden="true" />
					{t("Add an output to {stage}", { stage: label })}
				</button>
			)}
		</div>
	);
}


