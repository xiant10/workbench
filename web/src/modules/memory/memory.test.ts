import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, addRecord, getCounts, getTenantView, listMemory, listSuggestions, type MemoryRecord } from "./api.ts";
import { becomesSuggestion, canEdit, canRestore, canRetire, memoryOff, placeOf, recordId, reviewPlaces, sections, sourceSession, withMemory } from "./logic.ts";
import { curates } from "./OrgMemory.tsx";

// The scenarios of the workspace's openspec workbench/memory spec, against a fake t10-memory behind fetch: the
// screens draw what these functions answer.

const at = "2026-12-01T10:00:00Z";
const record = (over: Partial<MemoryRecord>): MemoryRecord => ({
	id: "mem_x", scope: "team", scope_ref: "collab:work_group:wg_1", team_name: "Platform", kind: "convention", text: "x", pinned: false, state: "active",
	source: "settings", author: "usr_dan", author_kind: "person", revision: 1, created_at: at, updated_at: at, ...over,
});

/** A small t10-memory: records, who the caller is, and what they may review. */
function fakeMemory(caller: { user: string; curator?: boolean; admin?: boolean; owns?: string[]; manages?: string[] }, records: MemoryRecord[]) {
	const calls: { method: string; path: string; body?: unknown }[] = [];
	const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
	const fetch = vi.fn(async (input: string, init?: RequestInit) => {
		const url = new URL(input, "http://workbench.test");
		const method = init?.method ?? "GET";
		const body = init?.body ? JSON.parse(String(init.body)) : undefined;
		calls.push({ method, path: url.pathname + url.search, body });
		const path = url.pathname.replace("/api/modules/memory", "");
		if (path === "/v1/settings") return reply({ person_on: true, team_on: true, org_on: true, curator: caller.curator ?? false, admin: caller.admin ?? false });
		if (path === "/v1/admin/memory-counts") {
			if (!caller.admin) return reply({ error: "forbidden", message: "" }, 403);
			const counts: Record<string, Record<string, number>> = { person: {}, team: {}, org: {} };
			for (const r of records) counts[r.scope]![r.state] = (counts[r.scope]![r.state] ?? 0) + 1;
			return reply({ counts });
		}
		if (path === "/v1/memory" && method === "GET") {
			const scope = url.searchParams.get("scope");
			const states = (url.searchParams.get("state") ?? "active").split(",");
			const owner = url.searchParams.get("owner") ?? caller.user;
			if (scope === "person" && owner !== caller.user && !caller.manages?.includes(owner) && !caller.admin) return reply({ error: "forbidden", message: "" }, 403);
			const found = records.filter((r) => r.scope === scope && states.includes(r.state) && (scope !== "team" || r.scope_ref === url.searchParams.get("team")) && (scope !== "person" || r.scope_ref === owner));
			return reply({ records: found.sort((a, b) => Number(b.pinned) - Number(a.pinned)) });
		}
		if (path === "/v1/memory" && method === "POST") {
			const made = record({ id: `mem_${records.length + 1}`, scope: body.scope, scope_ref: body.scope === "person" ? caller.user : body.scope === "team" ? body.team : "", kind: body.kind, text: body.text, pinned: body.pinned ?? false, author: caller.user, state: body.scope === "org" && !caller.curator ? "suggested" : "active" });
			records.push(made);
			return reply(made, 201);
		}
		const verb = path.match(/^\/v1\/memory\/([^/]+)\/(accept|reject|forget|retire|restore)$/);
		if (verb) {
			const found = records.find((r) => r.id === verb[1]);
			if (found === undefined) return reply({ error: "not_found", message: "" }, 404);
			const reviews = found.scope === "team" ? caller.owns?.includes(found.scope_ref) : found.scope === "org" ? caller.curator : caller.manages?.includes(found.scope_ref);
			if ((verb[2] === "accept" || verb[2] === "reject") && !reviews) return reply({ error: "forbidden", message: "" }, 403);
			found.state = verb[2] === "accept" || verb[2] === "restore" ? "active" : verb[2] === "reject" ? "rejected" : verb[2] === "retire" ? "retired" : "forgotten";
			if (verb[2] === "accept") found.reviewed_by = caller.user;
			return reply(found);
		}
		if (path === "/v1/suggestions") {
			const open = records.filter((r) => r.state === "suggested" && (r.scope === "team" ? caller.owns?.includes(r.scope_ref) : r.scope === "org" ? caller.curator : caller.manages?.includes(r.scope_ref)));
			const suggestions = open.map((r) => (r.scope === "person" ? { ...r, for: r.scope_ref } : r));
			return reply({ suggestions, count: suggestions.length });
		}
		return reply({ error: "not_found", message: "" }, 404);
	});
	vi.stubGlobal("fetch", fetch);
	return { calls, records };
}

beforeEach(() => vi.stubGlobal("crypto", { randomUUID: () => "req-1" }));
afterEach(() => vi.unstubAllGlobals());

describe("Settings has the person's memory", () => {
	it("Add and pin: a pinned preference is listed as pinned, first", async () => {
		const fake = fakeMemory({ user: "usr_alice" }, [record({ id: "mem_old", scope: "person", scope_ref: "usr_alice", kind: "fact", text: "Works in Shanghai" })]);
		await addRecord({ scope: "person", kind: "preference", text: "Answer in Chinese unless I write English", pinned: true });
		expect(fake.calls.at(-1)).toMatchObject({ method: "POST", path: "/api/modules/memory/v1/memory", body: { scope: "person", kind: "preference", pinned: true, text: "Answer in Chinese unless I write English", request_id: "req-1" } });
		const listed = await listMemory({ scope: "person" }, ["active"]);
		expect(listed[0]).toMatchObject({ text: "Answer in Chinese unless I write English", pinned: true, kind: "preference" });
		expect(fake.calls.at(-1)?.path).toBe("/api/modules/memory/v1/memory?scope=person&state=active");
	});

	it("links a record to its source conversation only while that conversation is listed", () => {
		const fromChat = record({ scope: "person", source: "conversation", source_session: "ti.0.s1" });
		expect(sourceSession(fromChat, new Set(["ti.0.s1"]))).toBe("ti.0.s1");
		expect(sourceSession(fromChat, new Set())).toBeUndefined();
		expect(sourceSession(record({ source: "settings" }), new Set(["ti.0.s1"]))).toBeUndefined();
	});
});

describe("A work group has a memory tab", () => {
	const suggested = record({ id: "mem_s", state: "suggested", text: "Reviews need two approvals", author: "acc_builder", author_kind: "agent" });
	const others = record({ id: "mem_o", text: "CI runs with make ci", author: "usr_erin" });
	const own = record({ id: "mem_m", text: "Standup at ten", author: "usr_mia" });
	const retired = record({ id: "mem_r", state: "retired", text: "Old rule", author: "usr_erin" });

	it("Owner accepts a teammate's suggestion: it moves to the team's memory, Builder as author and the owner as who accepted it", async () => {
		fakeMemory({ user: "usr_dan", owns: ["collab:work_group:wg_1"] }, [{ ...suggested }, { ...others }]);
		const owner = { user: "usr_dan", reviewer: true };
		const before = sections(await listMemory({ scope: "team", team: "collab:work_group:wg_1" }, ["active", "suggested", "retired"]), owner);
		expect(before.suggestions.map((r) => r.text)).toEqual(["Reviews need two approvals"]);
		await act("mem_s", "accept");
		const after = sections(await listMemory({ scope: "team", team: "collab:work_group:wg_1" }, ["active", "suggested", "retired"]), owner);
		expect(after.suggestions).toEqual([]);
		expect(after.active.find((r) => r.id === "mem_s")).toMatchObject({ author: "acc_builder", reviewed_by: "usr_dan", state: "active" });
	});

	it("Plain member: no suggestions section, and no edit or retire on what others added", () => {
		const member = { user: "usr_mia", reviewer: false };
		const parts = sections([suggested, others, own, retired], member);
		expect(parts.suggestions).toEqual([]);
		expect(parts.retired).toEqual([]);
		expect(canEdit(others, member)).toBe(false);
		expect(canRetire(others, member)).toBe(false);
		expect(canEdit(own, member)).toBe(true);
		expect(canRetire(own, member)).toBe(true);
	});

	it("lets an owner edit, retire and restore anything, and filters by kind", () => {
		const owner = { user: "usr_dan", reviewer: true };
		expect(canEdit(others, owner) && canRetire(others, owner)).toBe(true);
		expect(canRestore(retired, owner)).toBe(true);
		expect(canRestore(retired, { user: "usr_erin", reviewer: false })).toBe(false);
		expect(sections([others, record({ id: "mem_d", kind: "decision" })], owner, "decision").active.map((r) => r.id)).toEqual(["mem_d"]);
	});
});

describe("Administration has org memory", () => {
	it("Curator who isn't an admin: she may open the tab, and memory refuses her the settings and counts", async () => {
		fakeMemory({ user: "usr_eve", curator: true }, []);
		expect(await curates()).toBe(true);
		expect(await getTenantView()).toMatchObject({ curator: true, admin: false });
		await expect(getCounts()).rejects.toMatchObject({ status: 403 });
	});

	it("Admin counts: personal, team and org numbers, and no text", async () => {
		fakeMemory({ user: "usr_admin", admin: true }, [
			record({ id: "a", scope: "person", scope_ref: "usr_alice", text: "secret-ish personal" }),
			record({ id: "b", scope: "person", scope_ref: "usr_bob" }),
			record({ id: "c" }),
			record({ id: "d", scope: "org", scope_ref: "", state: "suggested" }),
		]);
		const counts = await getCounts();
		expect(counts).toEqual({ person: { active: 2 }, team: { active: 1 }, org: { suggested: 1 } });
		expect(JSON.stringify(counts)).not.toContain("personal");
		expect(await curates()).toBe(false);
	});
});

describe("An agent teammate's memory is shown to who answers for it", () => {
	it("Manager reviews: Carol accepts Builder's suggestion for itself, and it's active", async () => {
		fakeMemory({ user: "usr_carol", manages: ["acc_builder"] }, [record({ id: "mem_b", scope: "person", scope_ref: "acc_builder", state: "suggested", author: "acc_builder", author_kind: "agent", text: "Repo uses pnpm" })]);
		const listed = await listMemory({ scope: "person", owner: "acc_builder" }, ["active", "suggested"]);
		expect(listed.map((r) => r.state)).toEqual(["suggested"]);
		await act("mem_b", "accept");
		expect((await listMemory({ scope: "person", owner: "acc_builder" }, ["active"]))[0]).toMatchObject({ text: "Repo uses pnpm", reviewed_by: "usr_carol" });
	});

	it("refuses anyone else, so the tab hides", async () => {
		fakeMemory({ user: "usr_mia" }, []);
		await expect(listMemory({ scope: "person", owner: "acc_builder" }, ["active"])).rejects.toMatchObject({ status: 403 });
	});
});

describe("Home shows suggestions waiting on the person", () => {
	it("Two teams: the row counts 2, and opening it leads to each team's suggestions", async () => {
		fakeMemory({ user: "usr_dan", owns: ["collab:work_group:wg_1", "collab:work_group:wg_2"] }, [
			record({ id: "s1", state: "suggested" }),
			record({ id: "s2", state: "suggested", scope_ref: "collab:work_group:wg_2", team_name: "Design" }),
			record({ id: "s3", state: "suggested", scope_ref: "collab:work_group:wg_9", team_name: "Not his" }),
		]);
		const answer = await listSuggestions();
		expect(answer.count).toBe(2);
		const places = reviewPlaces(answer.suggestions, "usr_dan");
		expect(places.map((p) => [p.name, p.to, p.suggestions.length])).toEqual([
			["Platform", "work-groups/wg_1?view=memory", 1],
			["Design", "work-groups/wg_2?view=memory", 1],
		]);
	});

	it("A person with none gets no row", async () => {
		fakeMemory({ user: "usr_mia" }, [record({ id: "s1", state: "suggested" })]);
		expect((await listSuggestions()).count).toBe(0);
	});

	it("sends the org's to Administration and an agent's to its memory page", () => {
		const places = reviewPlaces([record({ id: "o", scope: "org", scope_ref: "", state: "suggested" }), { ...record({ id: "p", scope: "person", scope_ref: "acc_builder", state: "suggested" }), for: "acc_builder" }], "usr_carol");
		expect(places.map((p) => p.to)).toEqual(["admin?tab=memory", "memory/agents/acc_builder"]);
	});
});

describe("Drafts and done items name the scope", () => {
	it("Org draft from a member: it goes to the org and becomes a suggestion", () => {
		const place = placeOf("memory.remember", { scope: "org", text: "Fiscal year starts in April" });
		expect(place).toEqual({ scope: "org" });
		expect(becomesSuggestion("memory.remember", place, { curator: false })).toBe(true);
		expect(becomesSuggestion("memory.remember", place, { curator: true })).toBe(false);
	});

	it("names a team draft's team, a personal draft's owner, and an action's record", () => {
		expect(placeOf("memory.remember", { scope: "team", team: "collab:work_group:wg_1" })).toEqual({ scope: "team", team: "collab:work_group:wg_1" });
		expect(becomesSuggestion("memory.remember", { scope: "team", team: "x" }, { curator: false })).toBe(false);
		expect(becomesSuggestion("memory.suggest", { scope: "team", team: "x" }, { curator: false })).toBe(true);
		expect(placeOf("memory.remember", { scope: "person" })).toEqual({ scope: "person" });
		expect(placeOf("memory.forget", {}, { scope: "person", scope_ref: "usr_a" })).toEqual({ scope: "person" });
		expect(placeOf("memory.revise", {}, undefined)).toBeUndefined();
		expect(recordId("memory:memory:mem_1")).toBe("mem_1");
		expect(recordId("collab:work_item:wi_1")).toBeUndefined();
	});
});

describe("A conversation can be kept out of memory", () => {
	it("Turn off: the metadata reads memory off and keeps the rest", () => {
		const off = withMemory({ title: "Plan", about: ["collab:work_item:wi_1"] }, true);
		expect(off).toEqual({ title: "Plan", about: ["collab:work_item:wi_1"], memory: "off" });
		expect(memoryOff(off)).toBe(true);
		expect(withMemory(off, false).memory).toBe("on");
		expect(memoryOff(undefined)).toBe(false);
	});
});
