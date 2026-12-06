import { describe, expect, it } from "vitest";
import type { RecordRun } from "../automations/api.ts";
import { agentWork, needsPerson, resumeOffer } from "./agentState.ts";
import type { Item } from "./api.ts";

const item = (change: Partial<Item> = {}): Item => ({
	id: "wi_1", title: "T", description: "", status: "todo", priority: "normal", due_at: null, creator_id: "usr_a", version: 1,
	owners: ["acc_b"], collaborators: [], created_at: "2026-12-01T10:00:00Z", updated_at: "2026-12-01T10:00:00Z", ...change,
});
const run = (state: RecordRun["state"], at: string, change: Partial<RecordRun> = {}): RecordRun => ({
	id: `fir_${at}`, scheduled_for: at, state, finished_at: state === "running" || state === "claimed" ? null : at, automation_name: "x", principal: "acc_b", ...change,
});
const none = new Set<string>();

describe("what an agent holding a task is doing", () => {
	it("is nothing for a person's task or a closed one", () => {
		expect(agentWork(item({ owners: ["usr_a"] }), undefined, none, none)).toBeUndefined();
		expect(agentWork(item({ status: "done" }), undefined, none, none)).toBeUndefined();
	});
	it("is working while collab says it was woken and hasn't acted, or a run is going", () => {
		expect(agentWork(item({ working: [{ user_id: "acc_b", since: "2026-12-01T10:01:00Z" }] }), undefined, none, none)?.kind).toBe("working");
		expect(agentWork(item(), [run("running", "2026-12-01T10:02:00Z")], none, none)?.kind).toBe("working");
		expect(agentWork(item(), [run("claimed", "2026-12-01T10:02:00Z")], none, none)).toMatchObject({ kind: "queued", run: "fir_2026-12-01T10:02:00Z" });
	});
	it("says who stopped its run, and that the task needs a person", () => {
		const work = agentWork(item(), [run("stopped", "2026-12-01T10:07:00Z", { stopped_by: "usr_a" }), run("running", "2026-12-01T10:02:00Z")], none, none);
		expect(work).toMatchObject({ kind: "halted", by: "usr_a", since: "2026-12-01T10:07:00Z" });
		expect(needsPerson(work)).toBe(true);
	});
	it("isn't working once the run it was woken for has ended", () => {
		const woken = item({ working: [{ user_id: "acc_b", since: "2026-12-01T10:01:00Z" }] });
		expect(agentWork(woken, [run("done", "2026-12-01T10:04:00Z")], none, none)).toBeUndefined();
		expect(agentWork(woken, [run("done", "2026-12-01T09:00:00Z")], none, none)?.kind).toBe("working");
	});
	it("waits on whom it asked", () => {
		const work = agentWork(item({ questions: [{ id: "q", item_id: "wi_1", asker: "acc_b", to: "usr_a", first_to: "usr_a", question: "?", state: "open", asked_at: "2026-12-01T10:03:00Z" }] }), undefined, none, none);
		expect(work).toMatchObject({ kind: "asking", to: "usr_a" });
		expect(needsPerson(work)).toBe(false);
	});
	it("names its latest run's failure, not an older one's", () => {
		const runs = [run("failed", "2026-12-01T10:05:00Z", { problem: "model unavailable" }), run("done", "2026-12-01T10:01:00Z")];
		expect(agentWork(item(), runs, none, none)).toMatchObject({ kind: "failed", problem: "model unavailable" });
		expect(agentWork(item(), [run("done", "2026-12-01T10:06:00Z"), ...runs], none, none)).toBeUndefined();
	});
	it("is stopped without acting exactly when collab marks it, with no runs read", () => {
		const stalled = item({ stalled: [{ user_id: "acc_b", since: "2026-12-01T10:08:00Z", firing: "fir_1" }] });
		const work = agentWork(stalled, undefined, none, none);
		expect(work).toMatchObject({ kind: "stopped", since: "2026-12-01T10:08:00Z" });
		expect(needsPerson(work)).toBe(true);
		expect(agentWork(item(), undefined, none, none)).toBeUndefined();
	});
	it("is working again when it was woken after the mark", () => {
		const nudged = item({
			stalled: [{ user_id: "acc_b", since: "2026-12-01T10:08:00Z", firing: "fir_1" }],
			working: [{ user_id: "acc_b", since: "2026-12-01T10:09:00Z" }],
		});
		expect(agentWork(nudged, undefined, none, none)?.kind).toBe("working");
		const before = item({
			stalled: [{ user_id: "acc_b", since: "2026-12-01T10:08:00Z", firing: "fir_1" }],
			working: [{ user_id: "acc_b", since: "2026-12-01T10:01:00Z" }],
		});
		expect(agentWork(before, undefined, none, none)?.kind).toBe("stopped");
	});
	it("can't start while paused or without a runner, whatever collab says", () => {
		const busy = item({ working: [{ user_id: "acc_b", since: "2026-12-01T10:01:00Z" }] });
		expect(agentWork(busy, undefined, none, new Set(["acc_b"]))?.kind).toBe("paused");
		expect(agentWork(busy, undefined, new Set(["acc_b"]), none)?.kind).toBe("no_runner");
	});

	it("reads how the run ended from collab's mark, with no runs read", () => {
		const mark = (change: object) => item({ stalled: [{ user_id: "acc_b", since: "2026-12-01T10:08:00Z", firing: "fir_1", ...change }] });
		expect(agentWork(mark({ state: "done" }), undefined, none, none)).toMatchObject({ kind: "stopped" });
		expect(agentWork(mark({ state: "stopped", stopped_by: "usr_c" }), undefined, none, none)).toMatchObject({ kind: "halted", by: "usr_c", since: "2026-12-01T10:08:00Z" });
		expect(agentWork(mark({ state: "failed", reason: "time_limit" }), undefined, none, none)).toMatchObject({ kind: "failed", reason: "time_limit" });
		expect(agentWork(mark({ state: "skipped", reason: "no_runner" }), undefined, none, none)).toMatchObject({ kind: "skipped", reason: "no_runner" });
		// A failed mark with no reason reads as an error; paused wins over any mark.
		expect(agentWork(mark({ state: "failed" }), undefined, none, none)).toMatchObject({ kind: "failed", reason: "error" });
		expect(agentWork(mark({ state: "failed", reason: "time_limit" }), undefined, none, new Set(["acc_b"]))?.kind).toBe("paused");
	});
});

describe("whether Resume can work", () => {
	const at = "2026-12-01T10:00:00Z";
	const now = Date.parse("2026-12-01T11:00:00Z");
	it("is offered after a run ended without acting, was stopped, failed or was skipped", () => {
		for (const kind of ["stopped", "halted", "failed", "skipped"] as const) expect(resumeOffer({ kind, agent: "acc_b", since: at }, now)).toBe("resume");
		expect(resumeOffer({ kind: "working", agent: "acc_b" }, now)).toBeUndefined();
		expect(resumeOffer({ kind: "paused", agent: "acc_b" }, now)).toBeUndefined();
	});
	it("asks to reconnect a teammate that can't run", () => {
		for (const reason of ["consent_ended", "grant_refused", "not_teammate"]) expect(resumeOffer({ kind: "failed", agent: "acc_b", reason, since: at }, now)).toBe("reconnect");
	});
	it("waits for tomorrow once today's runs are used, then offers it", () => {
		expect(resumeOffer({ kind: "skipped", agent: "acc_b", reason: "daily_limit", since: at }, now)).toBe("used_today");
		expect(resumeOffer({ kind: "skipped", agent: "acc_b", reason: "daily_limit", since: at }, now + 24 * 60 * 60 * 1000)).toBe("resume");
		expect(resumeOffer({ kind: "skipped", agent: "acc_b", reason: "hop_limit", since: at }, now)).toBe("resume");
	});
});
