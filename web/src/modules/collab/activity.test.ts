import { describe, expect, it } from "vitest";
import { activity, cutoff, stageActors, taskHolders } from "./activity.ts";
import type { Comment, ItemEvent, Question } from "./api.ts";

const at = (seconds: number) => new Date(Date.UTC(2026, 11, 2, 15, 14, 0) + seconds * 1000).toISOString();
const comment = (id: string, author: string, seconds: number): Comment => ({ id, author_id: author, body: id, created_at: at(seconds) });
const event = (id: string, actor: string, kind: string, seconds: number, detail: Record<string, unknown> = {}): ItemEvent => ({ id, item_id: "wi_1", actor_user_id: actor, kind, detail, at: at(seconds) });
const question = (id: string, asker: string, to: string, seconds: number, rest: Partial<Question> = {}): Question => ({ id, item_id: "wi_1", asker, to, first_to: to, question: "?", state: "open", asked_at: at(seconds), ...rest });
const none = { comments: [], moreComments: false, events: [], moreEvents: false, questions: [] };

describe("activity", () => {
	it("puts comments, hand-offs and questions newest first, without comment or question event lines", () => {
		const entries = activity({
			...none,
			comments: [comment("c1", "lead", 0), comment("c2", "reviewer", 120)],
			events: [
				event("e0", "lead", "item.created", -5),
				event("e1", "lead", "comment.added", 0),
				event("e2", "builder", "question.asked", 10),
				event("e3", "lead", "question.answered", 20),
				event("e4", "builder", "workflow.moved", 60, { from_stage: "build", to_stage: "review" }),
			],
			questions: [question("q1", "builder", "lead", 10, { state: "answered", answer: "Yes", answered_by: "lead", answered_at: at(20) })],
		});
		expect(entries.map((entry) => `${entry.kind}:${entry.key}`)).toEqual(["comment:c2", "handoff:e4", "question:q1", "comment:c1", "event:e0"]);
	});

	it("puts its maker's comment inside a hand-off, past their own small changes", () => {
		const entries = activity({
			...none,
			comments: [comment("report", "builder", 40)],
			// As collab sends them, newest first: the link, then the move at the same instant.
			events: [event("move", "builder", "workflow.moved", 41, { from_stage: "build" }), event("link", "builder", "link.added", 41)],
		});
		expect(entries.map((entry) => entry.kind)).toEqual(["handoff", "changes"]);
		const move = entries[0];
		expect(move?.kind === "handoff" && move.report?.id).toBe("report");
	});

	it("leaves a comment alone when someone else wrote between, or it's too old", () => {
		const between = activity({
			...none,
			comments: [comment("report", "builder", 0), comment("other", "lead", 10)],
			events: [event("move", "builder", "workflow.moved", 20, { from_stage: "build" })],
		});
		expect(between.map((entry) => entry.key)).toEqual(["move", "other", "report"]);
		const old = activity({ ...none, comments: [comment("report", "builder", 0)], events: [event("move", "builder", "workflow.moved", 301, { from_stage: "build" })] });
		expect(old.map((entry) => entry.key)).toEqual(["move", "report"]);
	});

	it("joins one person's small changes in a row", () => {
		const entries = activity({
			...none,
			events: [event("a", "builder", "link.added", 0), event("b", "builder", "collaborator.added", 1), event("c", "lead", "link.added", 2)],
		});
		expect(entries.map((entry) => (entry.kind === "changes" ? entry.events.map((each) => each.id).join("+") : entry.key))).toEqual(["c", "a+b"]);
	});

	it("shows nothing older than the oldest loaded entry of a list that has more", () => {
		// Lists come newest first. Comments have older ones not loaded; events are all here.
		const sources = {
			...none,
			comments: [comment("c2", "lead", 200), comment("c1", "lead", 100)],
			moreComments: true,
			events: [event("e2", "lead", "item.updated", 300), event("e1", "lead", "item.created", -1)],
			questions: [question("early", "builder", "lead", 50), question("late", "builder", "lead", 150)],
		};
		expect(cutoff(sources)).toBe(Date.parse(at(100)));
		expect(activity(sources).map((entry) => entry.key)).toEqual(["e2", "c2", "late", "c1"]);
	});

	it("takes the later floor when both lists have more", () => {
		const sources = {
			...none,
			comments: [comment("c2", "lead", 200), comment("c1", "lead", 100)],
			moreComments: true,
			events: [event("e2", "lead", "item.updated", 300), event("e1", "lead", "item.updated", 150)],
			moreEvents: true,
		};
		expect(cutoff(sources)).toBe(Date.parse(at(150)));
		expect(activity(sources).map((entry) => entry.key)).toEqual(["e2", "c2", "e1"]);
	});

	it("shows a hand-off without its report until the report loads, then folds it in", () => {
		const move = event("move", "builder", "workflow.moved", 101, { from_stage: "build" });
		// The hand-off is the oldest event loaded, and older events wait: its report, a second earlier, is below the floor.
		const first = activity({ ...none, comments: [comment("later", "lead", 200), comment("report", "builder", 100)], events: [move], moreEvents: true });
		expect(first.map((entry) => entry.key)).toEqual(["later", "move"]);
		const handoff = first[1];
		expect(handoff?.kind).toBe("handoff");
		expect(handoff?.kind === "handoff" ? handoff.report : "none").toBeUndefined();
		const all = activity({ ...none, comments: [comment("later", "lead", 200), comment("report", "builder", 100)], events: [move] });
		expect(all.map((entry) => entry.key)).toEqual(["later", "move"]);
		const folded = all[1];
		expect(folded?.kind === "handoff" && folded.report?.id).toBe("report");
	});
});

describe("stageActors", () => {
	it("names who passed each stage last, and not a start", () => {
		expect(
			stageActors([
				event("start", "lead", "workflow.moved", 0, { to_stage: "build", reason: "auto_start" }),
				event("b1", "builder", "workflow.moved", 1, { from_stage: "build", to_stage: "review" }),
				event("r1", "reviewer-a", "workflow.moved", 2, { from_stage: "review", to_stage: "build", result: "changes" }),
				event("b2", "builder-2", "workflow.moved", 3, { from_stage: "build", to_stage: "review" }),
				event("r2", "reviewer-b", "workflow.moved", 4, { from_stage: "review", to_stage: "ship-eu", when: "EU" }),
			]),
		).toEqual({ build: "builder-2", review: "reviewer-b" });
	});

	it("names the same people whichever order the events come in", () => {
		const moves = [
			event("b1", "builder", "workflow.moved", 1, { from_stage: "build", to_stage: "review" }),
			event("r1", "reviewer-a", "workflow.moved", 2, { from_stage: "review", to_stage: "build", result: "changes" }),
			event("b2", "builder-2", "workflow.moved", 3, { from_stage: "build", to_stage: "review" }),
		];
		const oldestFirst = stageActors(moves);
		expect(stageActors([...moves].reverse())).toEqual(oldestFirst);
		expect(oldestFirst).toEqual({ build: "builder-2", review: "reviewer-a" });
	});
});

describe("taskHolders", () => {
	const stages = [
		{ id: "build", holders: ["builder"] },
		{ id: "review", holders: ["reviewer-a", "reviewer-b"] },
		{ id: "test", holders: ["tester"] },
		{ id: "approve", holders: ["lead"] },
	];
	it("names who did each passed stage, who holds this one, and the workflow's holders after", () => {
		expect(taskHolders(stages, "test", ["tester-2"], { build: "builder", review: "reviewer-a" }).map((stage) => stage.holders)).toEqual([["builder"], ["reviewer-a"], ["tester-2"], ["lead"]]);
	});
	it("names nobody at the current stage when the task has no owner, never the stage's configured holders", () => {
		expect(taskHolders(stages, "review", [], {})[1]?.holders).toEqual([]);
	});
});
