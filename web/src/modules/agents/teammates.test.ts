import { afterEach, describe, expect, it, vi } from "vitest";
import { EXTERNAL_INTAKE_EVENTS, INTAKE_EVENTS, INTAKE_INSTRUCTION, type IntakeAutomation, finishTeammate, intakeOutdated, needsUpdate, type Teammate } from "./teammates.ts";

const teammate: Teammate = {
	id: "tm_1", account: "acc_1", agent: "assistant", title: "Builder", state: "active", bundle_major: 1, created_by: "usr_a",
	created_at: "", updated_at: "", version: 1,
};

const automation = (event_kinds: string[], instruction: string): IntakeAutomation => ({
	id: "aut_1", name: "Builder intake", agent: "assistant", instruction, state: "active", trigger: "event", event_kinds, principal: "acc_1", runs_per_day: 24,
});

// An intake from before questions and before lists were work groups.
const before = ["work.offered", "work.assigned", "work.accepted", "work.declined", "work.commented", "list.item_added"];
const renamed = ["work.offered", "work.assigned", "work.accepted", "work.declined", "work.commented", "work_group.item_added"];
const oldInstruction = "Read the item with work_get, and its comments with work_search.";

type Call = { method: string; path: string; body?: unknown };

/** Answers the teammate's parts, and records every call. */
function serve(existing: IntakeAutomation | undefined): Call[] {
	const calls: Call[] = [];
	vi.stubGlobal("fetch", async (path: string, init: RequestInit = {}) => {
		const method = init.method ?? "GET";
		calls.push({ method, path, body: init.body === undefined ? undefined : JSON.parse(init.body as string) });
		const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
		if (path.includes("/intake")) return json({ user_id: "acc_1", everyone: false, units: [], work_groups: ["lst_1"] });
		if (method === "GET" && path.includes("/automations?principal=")) return json({ automations: existing === undefined ? [] : [existing] });
		return json(existing ?? automation(INTAKE_EVENTS, INTAKE_INSTRUCTION));
	});
	return calls;
}

afterEach(() => vi.unstubAllGlobals());

describe("intake events and instruction", () => {
	it("hear questions, for hosted and external teammates alike", () => {
		for (const events of [INTAKE_EVENTS, EXTERNAL_INTAKE_EVENTS]) {
			expect(events).toContain("work.asked");
			expect(events).toContain("work.answered");
		}
		expect(EXTERNAL_INTAKE_EVENTS).not.toContain("work_group.item_added");
		expect(INTAKE_EVENTS).toHaveLength(8);
	});

	it("start from the brief, pass with outputs, and ask and answer with the tools", () => {
		for (const want of ["work_brief", "work_advance", "output the brief says the stage owes", "work_ask", "work_answer"]) expect(INTAKE_INSTRUCTION).toContain(want);
		expect(INTAKE_INSTRUCTION).not.toContain("work_get");
		expect(INTAKE_INSTRUCTION).not.toContain("work_link");
	});
});

describe("an intake made before questions", () => {
	it("needs both updates, and none once made now", () => {
		expect(intakeOutdated(automation(before, oldInstruction), false)).toEqual({ events: ["work.asked", "work.answered"], renamed: ["list.item_added"], instruction: true });
		expect(needsUpdate(automation(INTAKE_EVENTS, INTAKE_INSTRUCTION), false)).toBe(false);
		expect(needsUpdate(automation(EXTERNAL_INTAKE_EVENTS, INTAKE_INSTRUCTION), true)).toBe(false);
		expect(intakeOutdated(automation([...renamed, "work.asked", "work.answered"], oldInstruction), false)).toEqual({ events: [], renamed: [], instruction: true });
	});

	it("finishing patches its events and instruction, keeping the automation", async () => {
		const calls = serve(automation(before, oldInstruction));
		await finishTeammate(teammate, { everyone: false, notify: "" });
		const writes = calls.filter((c) => c.method !== "GET");
		expect(writes).toEqual([
			{ method: "PATCH", path: "/api/modules/automations/admin/automations/aut_1", body: { event_kinds: [...renamed, "work.asked", "work.answered"], instruction: INTAKE_INSTRUCTION } },
		]);
	});

	it("an intake that names list.item_added is out of date, and finishing swaps in work_group.item_added", async () => {
		const old = [...INTAKE_EVENTS.filter((kind) => kind !== "work_group.item_added"), "list.item_added"];
		expect(needsUpdate(automation(old, INTAKE_INSTRUCTION), false)).toBe(true);
		const calls = serve(automation(old, INTAKE_INSTRUCTION));
		await finishTeammate(teammate, { everyone: false, notify: "" });
		const writes = calls.filter((c) => c.method !== "GET");
		expect(writes).toHaveLength(1);
		const kinds = (writes[0]?.body as { event_kinds: string[] }).event_kinds;
		expect(kinds).toContain("work_group.item_added");
		expect(kinds).not.toContain("list.item_added");
		expect(kinds).toHaveLength(8);
	});

	it("finishing a new teammate posts the eight events and the instruction", async () => {
		const calls = serve(undefined);
		await finishTeammate(teammate, { everyone: false, notify: "usr_a" });
		const posted = calls.find((c) => c.method === "POST")?.body as { event_kinds: string[]; instruction: string; target: string };
		expect(posted.event_kinds).toEqual(INTAKE_EVENTS);
		expect(posted.instruction).toBe(INTAKE_INSTRUCTION);
		expect(posted.target).toBe("session_per_ref");
	});

	it("finishing an up-to-date teammate changes nothing", async () => {
		const calls = serve(automation(INTAKE_EVENTS, INTAKE_INSTRUCTION));
		await finishTeammate(teammate, { everyone: false, notify: "" });
		expect(calls.filter((c) => c.method !== "GET")).toEqual([]);
	});
});
