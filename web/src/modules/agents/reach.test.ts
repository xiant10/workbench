import { describe, expect, it } from "vitest";
import type { PolicyRule } from "./api.ts";
import { isSimulated, readKnown, type ReachConnector, type ReachInput, type ReachTool, reach, rememberKnown, toolAllowed, verdictOf } from "./reach.ts";

const tool = (key: string): ReachTool => {
	const [owner, name] = key.split(":") as [string, string];
	return { owner, tool: name };
};

const base: ReachInput = { agent: "ti", surface: "teammate", tools: [], content: {}, keep: [], rules: [], connectors: [] };

describe("toolAllowed", () => {
	// The cases of the workspace's contracts/agent/tool-lists.json, which the harness and the tool gateway also run.
	const cases: [string, Parameters<typeof toolAllowed>[0], string[], string, boolean][] = [
		["no list", undefined, [], "collab:work_delete", true],
		["deny: off by name", { off: ["collab:work_delete"] }, [], "collab:work_delete", false],
		["deny: off by owner", { off: ["collab:*"] }, [], "collab:work_get", false],
		["deny: on wins", { off: ["collab:*"], on: ["collab:work_get"] }, [], "collab:work_get", true],
		["deny: kept wins", { off: ["collab:*"] }, ["collab:work_accept"], "collab:work_accept", true],
		["allow: on", { mode: "allow", on: ["collab:work_search"] }, [], "collab:work_search", true],
		["allow: rest off", { mode: "allow", on: ["collab:work_search"] }, [], "collab:work_delete", false],
		["allow: glob", { mode: "allow", on: ["crm:lead_*"] }, [], "crm:deal_update", false],
		["allow: empty keeps kept", { mode: "allow", on: [] }, ["collab:work_accept"], "collab:work_accept", true],
		["unknown mode", { mode: "only" as "allow", on: ["collab:work_get"] }, [], "collab:work_get", false],
	];
	for (const [name, tools, keep, key, allowed] of cases) it(name, () => expect(toolAllowed(tools, keep, key)).toBe(allowed));
});

describe("verdict order", () => {
	const perPerson: ReachConnector = { id: "con_mail", name: "mail", title: "Mail", perPerson: true };
	const deny = (extra: Partial<PolicyRule> = {}): PolicyRule => ({ id: "r1", server: "crm", tool: "lead_update", effect: "deny", ...extra });
	const approve: PolicyRule = { id: "r2", server: "*", tool: "*", effect: "approve", approvers: ["manager"] };

	it("kept beats off", () => {
		expect(verdictOf({ ...base, content: { tools: { mode: "allow", on: [] } }, keep: ["collab:work_accept"] }, tool("collab:work_accept"))).toEqual({ kind: "kept" });
	});
	it("policy still applies to a kept tool, as the gateway applies it", () => {
		const input = { ...base, content: { tools: { mode: "allow" as const, on: [] } }, keep: ["crm:lead_update"] };
		expect(verdictOf({ ...input, rules: [deny()] }, tool("crm:lead_update"))).toEqual({ kind: "denied", rule: "r1", partial: false });
		expect(verdictOf({ ...input, rules: [approve] }, tool("crm:lead_update"))).toEqual({ kind: "approve", rule: "r2", approvers: ["manager"], partial: false });
		expect(verdictOf(input, tool("crm:lead_update"))).toEqual({ kind: "kept" });
	});
	it("off beats policy", () => {
		expect(verdictOf({ ...base, content: { tools: { off: ["crm:*"] } }, rules: [deny()] }, tool("crm:lead_update"))).toEqual({ kind: "off" });
	});
	it("policy beats offered, for a teammate's runs only when the rule names agents or nobody", () => {
		const input = { ...base, content: { tools: { mode: "allow" as const, on: ["crm:lead_update"] } }, rules: [deny({ principal: "agent" })] };
		expect(verdictOf(input, tool("crm:lead_update"))).toEqual({ kind: "denied", rule: "r1", partial: false });
		expect(verdictOf({ ...input, surface: "agent" }, tool("crm:lead_update"))).toEqual({ kind: "offered" });
	});
	it("a rule for another agent doesn't apply", () => {
		expect(verdictOf({ ...base, rules: [deny({ agent: "assistant" })] }, tool("crm:lead_update"))).toEqual({ kind: "offered" });
	});
	it("a rule for some triggers is partial", () => {
		expect(verdictOf({ ...base, rules: [deny({ trigger: ["schedule"] })] }, tool("crm:lead_update"))).toEqual({ kind: "denied", rule: "r1", partial: true });
	});
	it("denied beats not for a teammate", () => {
		const rule: PolicyRule = { id: "r3", server: "mail", tool: "*", effect: "deny" };
		expect(verdictOf({ ...base, connectors: [perPerson], rules: [rule] }, tool("mail:send"))).toEqual({ kind: "denied", rule: "r3", partial: false });
	});
	it("a per-person connector isn't for a teammate, before approval", () => {
		expect(verdictOf({ ...base, connectors: [perPerson], rules: [approve] }, tool("mail:send"))).toEqual({ kind: "not_for_teammate", connector: "con_mail" });
	});
	it("approval names its approvers, defaulting as governance does", () => {
		expect(verdictOf({ ...base, rules: [approve] }, tool("collab:work_act"))).toEqual({ kind: "approve", rule: "r2", approvers: ["manager"], partial: false });
		const noApprovers: PolicyRule = { id: "r4", server: "*", tool: "*", effect: "approve" };
		expect(verdictOf({ ...base, rules: [noApprovers] }, tool("collab:work_act"))).toMatchObject({ approvers: ["principal", "owners"] });
	});
	it("approval beats needs connecting, on an agent's page", () => {
		const input = { ...base, surface: "agent" as const, connectors: [perPerson] };
		expect(verdictOf({ ...input, rules: [approve] }, tool("mail:send"))).toMatchObject({ kind: "approve" });
		expect(verdictOf(input, tool("mail:send"))).toEqual({ kind: "connect", connector: "con_mail" });
		expect(verdictOf({ ...input, connectors: [{ ...perPerson, connected: true }] }, tool("mail:send"))).toEqual({ kind: "offered" });
	});
	it("first matching rule decides", () => {
		const allowFirst: PolicyRule[] = [{ id: "a", server: "crm", tool: "lead_update", effect: "approve" }, deny()];
		expect(verdictOf({ ...base, rules: allowFirst }, tool("crm:lead_update"))).toMatchObject({ kind: "approve", rule: "a" });
	});
});

describe("reach", () => {
	it("marks what the draft changes", () => {
		const rows = reach({ ...base, tools: [tool("collab:work_send"), tool("collab:work_get")], published: {}, content: { tools: { off: ["collab:work_send"] } } });
		expect(rows.map((row) => [row.key, row.verdict.kind, row.changed])).toEqual([
			["collab:work_get", "offered", false],
			["collab:work_send", "off", true],
		]);
	});
	it("marks tools new since the last publish, in allow mode only", () => {
		const input = { ...base, tools: [tool("collab:work_archive"), tool("collab:work_get")], content: { tools: { mode: "allow" as const, on: [] } }, known: ["collab:work_get"] };
		expect(reach(input).find((row) => row.key === "collab:work_archive")?.isNew).toBe(true);
		expect(reach(input).find((row) => row.key === "collab:work_get")?.isNew).toBe(false);
		expect(reach({ ...input, content: {} }).every((row) => !row.isNew)).toBe(true);
		expect(reach({ ...input, known: undefined }).every((row) => !row.isNew)).toBe(true);
	});
});

describe("known tools", () => {
	it("round-trips, and reads nothing from a bad entry", () => {
		const store = new Map<string, string>();
		const storage = { setItem: (k: string, v: string) => void store.set(k, v), getItem: (k: string) => store.get(k) ?? null };
		rememberKnown(storage, "k", ["collab:work_get"]);
		expect(readKnown(storage, "k")).toEqual(["collab:work_get"]);
		store.set("k", "{");
		expect(readKnown(storage, "k")).toBeUndefined();
		expect(readKnown(storage, "missing")).toBeUndefined();
	});
});

describe("isSimulated", () => {
	it("finds the mark as JSON or inside a result's text", () => {
		expect(isSimulated({ simulated: true, tool: "x" })).toBe(true);
		expect(isSimulated({ content: [{ type: "text", text: '{"simulated": true, "check": {}}' }] })).toBe(true);
		expect(isSimulated({ content: [{ type: "text", text: "nothing" }] })).toBe(false);
		expect(isSimulated({ simulated: false })).toBe(false);
	});
});
