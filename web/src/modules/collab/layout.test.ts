import { describe, expect, it } from "vitest";
import { backsFrom, crossings, layout } from "./layout.ts";

const line = [{ id: "build" }, { id: "review" }, { id: "test" }];

const branch = [
	{ id: "triage", next: [{ stage: "fix", when: "it's a bug" }, { stage: "design", when: "it's a feature" }] },
	{ id: "fix", next: [{ stage: "review" }] },
	{ id: "design" },
	{ id: "build" },
	{ id: "review" },
	{ id: "ship" },
];

describe("layout", () => {
	it("draws a workflow without ways in one row, in order", () => {
		const laid = layout(line);
		expect(laid.branched).toBe(false);
		expect(laid.column).toEqual({ build: 1, review: 2, test: 3 });
		expect(laid.row).toEqual({ build: 0, review: 0, test: 0 });
		expect(laid.columns).toBe(3);
		expect(laid.rows).toBe(1);
		expect(laid.edges).toEqual([
			{ from: "start", to: "build" },
			{ from: "build", to: "review" },
			{ from: "review", to: "test" },
			{ from: "test", to: "done" },
		]);
	});

	it("stacks the ways of a split in one column and labels them", () => {
		const laid = layout(branch);
		expect(laid.branched).toBe(true);
		expect(laid.column).toEqual({ triage: 1, fix: 2, design: 2, build: 3, review: 4, ship: 5 });
		expect(laid.row).toEqual({ triage: 0, fix: 0, design: 1, build: 1, review: 0, ship: 0 });
		expect(laid.columns).toBe(5);
		expect(laid.rows).toBe(2);
		expect(laid.edges).toContainEqual({ from: "triage", to: "fix", when: "it's a bug" });
		expect(laid.edges).toContainEqual({ from: "triage", to: "design", when: "it's a feature" });
	});

	it("joins ways of different lengths at the later column", () => {
		const laid = layout(branch);
		const into = laid.edges.filter((edge) => edge.to === "review").map((edge) => edge.from);
		expect(into).toEqual(["fix", "build"]);
		// Fix's one way is unlabelled, and the join keeps the row its first way gave it.
		expect(laid.edges.find((edge) => edge.from === "fix")).toEqual({ from: "fix", to: "review" });
		expect(laid.doneRow).toBe(0);
	});

	it("gives a stage nothing reaches a free place", () => {
		const laid = layout([{ id: "a", next: [{ stage: "c" }] }, { id: "b" }, { id: "c" }]);
		expect(laid.column.b).toBe(1);
		expect(laid.row.b).toBe(1);
	});
});

describe("crossings", () => {
	const stages = (fix: { stage: string }[] = []) => [
		{ id: "triage", next: [{ stage: "fix", when: "it's a bug" }, { stage: "design", when: "it's a feature" }] },
		{ id: "fix", next: fix },
		{ id: "design", next: [] },
		{ id: "build", next: [] },
		{ id: "review", next: [] },
		{ id: "ship", next: [] },
	];

	it("finds a stage that would pass by order into another way of a split, with where its ways could meet", () => {
		expect(crossings(stages())).toEqual({ fix: { into: "design", split: "triage", instead: ["build", "review", "ship"] } });
	});

	it("leaves a stage whose way was set, even to the same stage", () => {
		expect(crossings(stages([{ stage: "review" }]))).toEqual({});
		expect(crossings(stages([{ stage: "design" }]))).toEqual({});
	});

	it("finds nothing on a workflow without a split", () => {
		expect(crossings([{ id: "a", next: [] }, { id: "b", next: [] }, { id: "c", next: [] }])).toEqual({});
	});
});

describe("backsFrom", () => {
	const sdlc = [{ id: "build" }, { id: "review", on_changes: "build" }, { id: "test", on_changes: "build" }, { id: "approve" }];
	it("keeps only the current stage's way back", () => {
		expect(backsFrom(sdlc, "review").map((stage) => stage.on_changes)).toEqual([undefined, "build", undefined, undefined]);
	});
	it("keeps none at a stage that sends nothing back, or with no stage", () => {
		expect(backsFrom(sdlc, "approve").some((stage) => stage.on_changes !== undefined)).toBe(false);
		expect(backsFrom(sdlc, undefined).some((stage) => stage.on_changes !== undefined)).toBe(false);
	});
});
