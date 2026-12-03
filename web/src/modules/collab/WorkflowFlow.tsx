import { AlertCircle, Bot, Check, CircleDot, FastForward, Flag, Link2, Plus, Undo2, Unplug } from "lucide-react";
import { type CSSProperties, type DragEvent, useEffect, useLayoutEffect, useRef, useState } from "react";
import { useI18n } from "../../lib/i18n.tsx";
import { Avatar } from "../../lib/ui.tsx";
import type { Stage, Way } from "./api.ts";
import { type Edge, type Layout, layout } from "./layout.ts";
import type { OutputDraft, OutputKind } from "./outputs.ts";
import { usePeople } from "./usePeople.ts";
import "./flow.css";

/** A stage as the diagram draws it, from a saved workflow or from the editor's draft. */
export type FlowStage = { id: string; name: string; holders: string[]; on_changes?: string; guide?: string; skip_when?: string; next?: Way[]; outputs: { title: string; kind: OutputKind; required: boolean }[] };

export const flowOf = (stages: Stage[]): FlowStage[] =>
	stages.map((stage, index) => ({
		id: stage.id ?? `stage_${index}`,
		name: stage.name,
		holders: stage.holders,
		on_changes: stage.on_changes,
		guide: stage.guide,
		skip_when: stage.skip_when,
		...(stage.next === undefined || stage.next.length === 0 ? {} : { next: stage.next }),
		outputs: (stage.outputs?.order ?? []).flatMap((key) => {
			const field = stage.outputs?.properties[key];
			if (field === undefined) return [];
			const kind: OutputKind = field.type === "link" ? "link" : field.type === "boolean" ? "boolean" : field.type === "number" || field.type === "integer" ? "number" : field.enum !== undefined ? "choice" : "string";
			return [{ title: field.title ?? key, kind, required: stage.outputs?.required.includes(key) ?? false }];
		}),
	}));

export const flowOfDrafts = (stages: { id: string; name: string; holders: string[]; on_changes: string; guide: string; skip_when: string; next: Way[]; outputs: OutputDraft[] }[]): FlowStage[] =>
	stages.map((stage) => ({
		...stage,
		on_changes: stage.on_changes === "" ? undefined : stage.on_changes,
		next: stage.next.filter((way) => way.stage !== ""),
		outputs: stage.outputs.filter((output) => output.title.trim() !== "").map((output) => ({ title: output.title.trim(), kind: output.kind, required: output.required })),
	}));

/** Ways back, each in its own lane below the stages so that two never cross: a lane takes column spans that don't overlap. */
function lanes(stages: FlowStage[], column: Record<string, number>) {
	const edges = stages
		.map((stage, at) => ({ at, to: stages.findIndex((other) => other.id === stage.on_changes), stage }))
		.filter((edge) => edge.to >= 0 && edge.to < edge.at)
		.map((edge) => ({ from: column[edge.stage.id] ?? edge.at + 1, to: column[stages[edge.to]?.id ?? ""] ?? edge.to + 1, toName: stages[edge.to]?.name ?? "", stage: edge.stage }))
		.sort((a, b) => a.from - a.to - (b.from - b.to));
	const rows: { to: number; from: number }[][] = [];
	return edges.map((edge) => {
		let row = rows.findIndex((taken) => taken.every((other) => edge.from < other.to || edge.to > other.from));
		if (row < 0) row = rows.push([]) - 1;
		rows[row]?.push(edge);
		return { ...edge, row };
	});
}

export type FlowEdit = {
	/** A stage's ID, or "settings" for the start. */
	selected: string;
	onSelect(id: string): void;
	onInsert(at: number): void;
	onMove(from: number, to: number): void;
	problems: Record<string, string[]>;
};

/**
 * A list's workflow as a flow: a start, its stages left to right with who holds each and what each hands on, done, and each
 * way back drawn underneath. On a task it marks where the task is; in the editor each stage is picked, dragged or added to.
 */
export function FlowDiagram({
	stages,
	current,
	compact,
	counts,
	autoStart,
	edit,
	nameOf,
	noRunner,
}: {
	stages: FlowStage[];
	current?: string;
	compact?: boolean;
	counts?: Record<string, number>;
	autoStart?: boolean;
	edit?: FlowEdit;
	/** Names holders that aren't accounts yet, such as New team's roles before it makes them. */
	nameOf?: (holder: string) => string | undefined;
	/** Holders whose work only a runner beside the code takes, and that have none connected. */
	noRunner?: Set<string>;
}) {
	const { t } = useI18n();
	const people = usePeople();
	const name = (holder: string) => nameOf?.(holder) ?? people.name(holder);
	const [dragging, setDragging] = useState<number | null>(null);
	const box = useRef<HTMLDivElement>(null);
	// Where a task stands is in view on a narrow screen too: the flow scrolls its own row, never the page.
	useEffect(() => {
		const flow = box.current;
		const here = flow?.querySelector<HTMLElement>(".flow-node.current");
		if (flow === null || here === null || here === undefined || flow.scrollWidth <= flow.clientWidth) return;
		const at = here.getBoundingClientRect();
		flow.scrollLeft += at.left - flow.getBoundingClientRect().left - (flow.clientWidth - at.width) / 2;
	}, [current]);
	const [over, setOver] = useState<number | null>(null);
	const at = stages.findIndex((stage) => stage.id === current);
	const laid = layout(stages);
	const branched = laid.branched;
	const back = lanes(stages, laid.column);
	const columns = laid.columns + 2;
	const canvas = useRef<HTMLDivElement>(null);
	const lines = useLines(canvas, branched ? laid : undefined);
	const drop = (index: number) => (event: DragEvent) => {
		event.preventDefault();
		if (dragging !== null && dragging !== index) edit?.onMove(dragging, index);
		setDragging(null);
		setOver(null);
	};
	// A branching workflow's lines are drawn over the grid (useLines), so a cell keeps only the editor's place to add a stage.
	const arrow = (after: number) => (
		<span className={`flow-arrow${branched ? " bare" : ""}${!branched && at >= 0 && after <= at ? " reached" : ""}`} aria-hidden={edit === undefined ? "true" : undefined}>
			{!branched && (
				<svg viewBox="0 0 40 10" preserveAspectRatio="none" aria-hidden="true">
					<line x1="0" y1="5" x2="36" y2="5" />
					<path d="M33 1 L39 5 L33 9" />
				</svg>
			)}
			{edit !== undefined && stages.length < 12 && (
				<button type="button" className="flow-insert" aria-label={after === 0 ? t("Add a stage at the start") : t("Add a stage after {stage}", { stage: stages[after - 1]?.name || t("Stage {n}", { n: after }) })} onClick={() => edit.onInsert(after)}>
					<Plus size={12} aria-hidden="true" />
				</button>
			)}
		</span>
	);
	return (
		<div ref={box} className={`flow${compact === true ? " compact" : ""}${edit !== undefined ? " editing" : ""}${branched ? " branched" : ""}`}>
			<div ref={canvas} className="flow-canvas">
			<ol className="flow-grid" style={{ gridTemplateColumns: `auto repeat(${laid.columns}, minmax(${compact === true ? 8 : 9.5}rem, 1fr)) auto` }} aria-label={t("Workflow")}>
				<li className="flow-cell flow-end-cell" style={{ gridColumn: 1, gridRow: 1 }}>
					{edit === undefined ? (
						<span data-flow="start" className="flow-terminal" title={autoStart === true ? t("New tasks start at {stage}.", { stage: stages[0]?.name ?? "" }) : t("Tasks join the workflow when someone starts them.")}>
							<CircleDot size={14} aria-hidden="true" />
							{t("Start")}
						</span>
					) : (
						<button type="button" data-flow="start" className={`flow-terminal${edit.selected === "settings" ? " selected" : ""}`} aria-pressed={edit.selected === "settings"} onClick={() => edit.onSelect("settings")}>
							<CircleDot size={14} aria-hidden="true" />
							{t("Start")}
						</button>
					)}
					{arrow(0)}
				</li>
				{stages.map((stage, index) => {
					const problems = edit?.problems[stage.id] ?? [];
					// A branching workflow doesn't say which way a task came, so on it only the task's stage is marked.
					const state = index === at ? " current" : branched ? "" : at >= 0 && index < at ? " passed" : at >= 0 ? " ahead" : "";
					const column = laid.column[stage.id] ?? index + 1;
					const row = laid.row[stage.id] ?? 0;
					const body = (
						<>
							<span className="flow-node-head">
								<span className="flow-index" aria-hidden="true">
									{state === " passed" ? <Check size={11} /> : branched ? column : index + 1}
								</span>
								<strong className="flow-name">{stage.name || t("Untitled stage")}</strong>
								{counts !== undefined && (counts[stage.id] ?? 0) > 0 && <span className="flow-count">{t("{n} open", { n: counts[stage.id] ?? 0 })}</span>}
								{problems.length > 0 && <AlertCircle size={14} className="flow-problem" aria-label={problems.join(". ")} />}
								{/* On the task page the line above the flow names the stage, so the compact flow leaves the room to its name. */}
								{index === at && compact !== true && <span className="flow-here">{t("Here")}</span>}
							</span>
							<span className="flow-holders">
								{stage.holders.filter((holder) => holder !== "").length === 0 ? (
									<span className="quiet">{t("No holder yet")}</span>
								) : (
									stage.holders
										.filter((holder) => holder !== "")
										.map((holder) => (
											<span key={holder} className="flow-holder">
												<Avatar name={name(holder)} size={compact === true ? 18 : 20} />
												<span className="flow-holder-name">{name(holder)}</span>
												{(holder.startsWith("acc_") || holder.startsWith("role:")) && <Bot size={12} className="quiet" aria-label={t("Agent")} />}
											</span>
										))
								)}
							</span>
							{stage.holders.some((holder) => noRunner?.has(holder) === true) && (
								<span
									className="flow-norunner"
									title={t("{name} works through a runner beside your code, and none is connected, so its work waits.", { name: stage.holders.filter((holder) => noRunner?.has(holder) === true).map(name).join(", ") })}
								>
									<Unplug size={11} aria-hidden="true" />
									{t("No runner")}
								</span>
							)}
							{compact !== true && stage.outputs.length > 0 && (
								<span className="flow-outputs">
									<span className="flow-label" aria-hidden="true">{t("Hands on")}</span>
									<span className="sr-only">{t("{stage} hands on:", { stage: stage.name })} </span>
									{stage.outputs.map((output, i) => (
										<span key={i} className={`flow-output${output.required ? " required" : ""}`} title={output.required ? t("Required") : t("Optional")}>
											{output.kind === "link" && <Link2 size={11} aria-hidden="true" />}
											{output.title}
											{output.required && <span className="sr-only"> {t("(required)")}</span>}
											{i < stage.outputs.length - 1 && <span className="sr-only">, </span>}
										</span>
									))}
								</span>
							)}
							{compact !== true && stage.guide !== undefined && stage.guide !== "" && <span className="flow-guide">{stage.guide}</span>}
							{index > 0 && stage.skip_when !== undefined && stage.skip_when !== "" && (
								<span className="flow-skip" title={t("May be skipped when: {when}", { when: stage.skip_when })}>
									<FastForward size={11} aria-hidden="true" />
									{compact === true ? t("optional") : t("Skip when {when}", { when: stage.skip_when })}
								</span>
							)}
						</>
					);
					return (
						<li
							key={stage.id}
							className={`flow-cell${over === index && dragging !== index ? " drop" : ""}${dragging === index ? " dragging" : ""}`}
							style={{ gridColumn: column + 1, gridRow: row + 1, ...(branched && row < laid.rows - 1 ? { marginBottom: "var(--flow-row-gap)" } : {}) }}
							onDragOver={edit === undefined ? undefined : (event) => { event.preventDefault(); setOver(index); }}
							onDragLeave={edit === undefined ? undefined : () => setOver((was) => (was === index ? null : was))}
							onDrop={edit === undefined ? undefined : drop(index)}
						>
							{edit === undefined ? (
								<div data-flow={stage.id} className={`flow-node${state}`} aria-current={index === at ? "step" : undefined}>
									{body}
								</div>
							) : (
								<button
									type="button"
									data-flow={stage.id}
									className={`flow-node${edit.selected === stage.id ? " selected" : ""}${problems.length > 0 ? " invalid" : ""}`}
									aria-pressed={edit.selected === stage.id}
									aria-label={t("Edit {stage}", { stage: stage.name || t("Stage {n}", { n: index + 1 }) })}
									draggable
									onDragStart={(event) => {
										event.dataTransfer.effectAllowed = "move";
										event.dataTransfer.setData("text/plain", stage.id);
										setDragging(index);
									}}
									onDragEnd={() => {
										setDragging(null);
										setOver(null);
									}}
									onClick={() => edit.onSelect(stage.id)}
								>
									{body}
								</button>
							)}
							{arrow(index + 1)}
						</li>
					);
				})}
				<li className="flow-cell flow-end-cell" style={{ gridColumn: columns, gridRow: laid.doneRow + 1 }}>
					<span data-flow="done" className="flow-terminal done">
						<Flag size={13} aria-hidden="true" />
						{t("Done")}
					</span>
				</li>
				{back.map((edge) => (
					<li
						key={edge.stage.id}
						className="flow-back"
						style={{ gridColumn: `${edge.to + 1} / ${edge.from + 2}`, gridRow: laid.rows + edge.row + 1, "--span": edge.from - edge.to + 1, "--depth": edge.row } as CSSProperties}
					>
						<span className="flow-back-line" aria-hidden="true" />
						<span className="flow-back-label">
							<Undo2 size={11} aria-hidden="true" />
							{t("{from} sends changes back to {to}", { from: edge.stage.name, to: edge.toName })}
						</span>
					</li>
				))}
			</ol>
			{lines !== null && (
				<>
					<svg className="flow-lines" width={lines.width} height={lines.height} aria-hidden="true">
						{lines.paths.map((line) => (
							<path key={line.key} d={line.d} />
						))}
					</svg>
					{lines.labels.map((label) => (
						<span key={label.key} className="flow-way" style={{ left: label.x, top: label.y }} title={label.text}>
							{label.text}
						</span>
					))}
				</>
			)}
			</div>
		</div>
	);
}

type Lines = { width: number; height: number; paths: { key: string; d: string }[]; labels: { key: string; x: number; y: number; text: string }[] };

/**
 * The lines of a branching workflow, measured from where each stage was laid out: from the right of one stage, at its name,
 * to the left of the next. A split bends right after its stage, so each way's label sits on its own line in the gap.
 */
function useLines(canvas: { current: HTMLDivElement | null }, laid: Layout | undefined): Lines | null {
	const [lines, setLines] = useState<Lines | null>(null);
	const edges = laid?.edges;
	const key = JSON.stringify(edges ?? null);
	useLayoutEffect(() => {
		const root = canvas.current;
		if (root === null || edges === undefined) {
			setLines(null);
			return;
		}
		const measure = () => setLines(draw(root, edges));
		measure();
		const observer = new ResizeObserver(measure);
		observer.observe(root);
		return () => observer.disconnect();
		// The edges are compared by their key, so a new array with the same lines doesn't measure again.
	}, [key, canvas]);
	return lines;
}

function draw(root: HTMLElement, edges: Edge[]): Lines {
	const box = root.getBoundingClientRect();
	const find = (id: string) => root.querySelector<HTMLElement>(`[data-flow="${CSS.escape(id)}"]`);
	const anchor = (element: HTMLElement) => {
		const rect = element.getBoundingClientRect();
		const head = element.querySelector(".flow-node-head")?.getBoundingClientRect() ?? rect;
		return { left: rect.left - box.left, right: rect.right - box.left, y: head.top + head.height / 2 - box.top };
	};
	const paths: Lines["paths"] = [];
	const labels: Lines["labels"] = [];
	for (const edge of edges) {
		const from = find(edge.from);
		const to = find(edge.to);
		if (from === null || to === null) continue;
		const a = anchor(from);
		const b = anchor(to);
		const x1 = a.right + 2;
		const x2 = b.left - 2;
		const bend = Math.min(x2 - x1, 40);
		const key = `${edge.from}>${edge.to}`;
		const head = `M${x2 - 6} ${b.y - 4} L${x2} ${b.y} L${x2 - 6} ${b.y + 4}`;
		if (Math.abs(a.y - b.y) < 1) {
			paths.push({ key, d: `M${x1} ${a.y} H${x2} ${head}` });
		} else if (edge.when !== undefined) {
			paths.push({ key, d: `M${x1} ${a.y} C${x1 + bend / 2} ${a.y} ${x1 + bend / 2} ${b.y} ${x1 + bend} ${b.y} H${x2} ${head}` });
		} else {
			paths.push({ key, d: `M${x1} ${a.y} H${x2 - bend} C${x2 - bend / 2} ${a.y} ${x2 - bend / 2} ${b.y} ${x2} ${b.y} ${head}` });
		}
		if (edge.when !== undefined) labels.push({ key, x: (x1 + x2) / 2, y: b.y, text: edge.when });
	}
	return { width: root.scrollWidth, height: root.scrollHeight, paths, labels };
}
