/** A way from a stage to a later one, with when to take it: as collab keeps a stage's `next`. */
export type Way = { stage: string; when?: string };

/** What the layout needs of a stage. */
export type LaidStage = { id: string; next?: Way[] };

/** A line of the diagram: from a stage, or the start, to a stage or done. `when` labels a way at a split. */
export type Edge = { from: string | "start"; to: string | "done"; when?: string };

export type Layout = {
	/** Whether any stage names its ways: then the diagram is a graph, else one row as before. */
	branched: boolean;
	/** Each stage's column, 1 for the first, by its longest way from the first. */
	column: Record<string, number>;
	/** Each stage's row, 0 for the top. */
	row: Record<string, number>;
	/** The number of stage columns, and of rows. */
	columns: number;
	rows: number;
	/** The row done is drawn in: the last stage's. */
	doneRow: number;
	edges: Edge[];
};

/** The stages a stage goes on to, by index: its ways, else the next in order, else none after the last. */
export function waysOf<S extends LaidStage>(stages: S[], index: number): Way[] {
	const own = stages[index]?.next ?? [];
	if (own.length > 0) return own;
	const next = stages[index + 1];
	return next === undefined ? [] : [{ stage: next.id }];
}

/**
 * Where each stage of a workflow goes on the diagram. Ways only go forward in the list, so one pass in list order gives each
 * stage's column as one more than the largest of the stages that go on to it. Rows follow the ways: a stage's first way keeps
 * its row, each other way takes the next free row in its column, and a stage several ways meet at keeps the row the first gave it.
 */
export function layout<S extends LaidStage>(stages: S[]): Layout {
	const index = new Map(stages.map((stage, i) => [stage.id, i]));
	const column: Record<string, number> = {};
	const row: Record<string, number> = {};
	const edges: Edge[] = [];
	stages.forEach((stage, i) => {
		column[stage.id] ??= 1;
		for (const way of waysOf(stages, i)) {
			if ((index.get(way.stage) ?? -1) <= i) continue;
			column[way.stage] = Math.max(column[way.stage] ?? 1, (column[stage.id] ?? 1) + 1);
		}
	});
	const taken = new Set<string>();
	const place = (id: string, wanted: number) => {
		let at = wanted;
		while (taken.has(`${column[id]}:${at}`)) at++;
		row[id] = at;
		taken.add(`${column[id]}:${at}`);
	};
	if (stages[0] !== undefined) {
		place(stages[0].id, 0);
		edges.push({ from: "start", to: stages[0].id });
	}
	stages.forEach((stage, i) => {
		// A stage nothing reaches, which the editor flags, still gets a place.
		if (row[stage.id] === undefined) place(stage.id, 0);
		const ways = waysOf(stages, i);
		if (ways.length === 0) edges.push({ from: stage.id, to: "done" });
		ways.forEach((way, n) => {
			if ((index.get(way.stage) ?? -1) <= i) return;
			edges.push({ from: stage.id, to: way.stage, ...(ways.length > 1 && way.when !== undefined && way.when !== "" ? { when: way.when } : {}) });
			if (row[way.stage] === undefined) place(way.stage, (row[stage.id] ?? 0) + n);
		});
	});
	const last = stages[stages.length - 1];
	return {
		branched: stages.some((stage) => (stage.next ?? []).length > 0),
		column,
		row,
		columns: Math.max(0, ...Object.values(column)),
		rows: Math.max(0, ...Object.values(row)) + 1,
		doneRow: last === undefined ? 0 : (row[last.id] ?? 0),
		edges,
	};
}

/**
 * How far along a stage is: its place and the count of stages, or on a branching workflow its column of the diagram's
 * columns, as no single line of stages runs through it. `at` is -1 when the stage isn't on the workflow.
 */
export function stageStep(stages: { id?: string; next?: Way[] }[], id: string | undefined): { at: number; all: number; branched: boolean } {
	const laid = layout(stages.map((stage, index) => ({ ...stage, id: stage.id ?? `stage_${index}` })));
	if (!laid.branched) return { at: stages.findIndex((each) => each.id === id), all: stages.length, branched: false };
	const column = id === undefined ? undefined : laid.column[id];
	return { at: column === undefined ? -1 : column - 1, all: laid.columns, branched: true };
}

/** A stage that passes, by list order, into a stage on another way of a split: where it crosses, and where it could go instead. */
export type Crossing = { into: string; split: string; instead: string[] };

/**
 * The stages whose default next stage is on another way of a split before them, as Fix would pass to Design when Triage splits
 * into the two: only a stage with no ways of its own, since a way set on purpose is the owner's choice.
 */
export function crossings(stages: { id: string; next: Way[] }[]): Record<string, Crossing> {
	const reach = (from: number) => {
		const seen = new Set<string>();
		const queue = [from];
		while (queue.length > 0) {
			const at = queue.shift() as number;
			for (const way of waysOf(stages, at)) {
				if (seen.has(way.stage)) continue;
				seen.add(way.stage);
				const index = stages.findIndex((each) => each.id === way.stage);
				if (index > at) queue.push(index);
			}
		}
		return seen;
	};
	const found: Record<string, Crossing> = {};
	stages.forEach((stage, index) => {
		const following = stages[index + 1];
		if (stage.next.length > 0 || following === undefined) return;
		const split = stages.find((each, at) => at < index && each.next.length > 1 && each.next.some((way) => way.stage === following.id) && reach(at).has(stage.id));
		if (split === undefined) return;
		const ahead = reach(index + 1);
		found[stage.id] = { into: following.id, split: split.id, instead: stages.filter((each) => ahead.has(each.id)).map((each) => each.id).slice(0, 3) };
	});
	return found;
}

/**
 * On a task, only the way back from the stage it's at is drawn: the stages with every other `on_changes` left out, so their
 * lanes take no room. With no current stage, none is drawn.
 */
export function backsFrom<S extends { id: string; on_changes?: string }>(stages: S[], current: string | undefined): S[] {
	return stages.map((stage) => (stage.id === current || stage.on_changes === undefined ? stage : { ...stage, on_changes: undefined }));
}
