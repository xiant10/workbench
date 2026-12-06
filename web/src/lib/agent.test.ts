import { afterEach, describe, expect, it, vi } from "vitest";
import { EMPTY_KEPT_MS, inHistory, listAgents, type SessionInfo, sessionTitle, supports, titleOf } from "./agent.ts";

afterEach(() => {
	vi.unstubAllGlobals();
});

/** Answers each agent's `agents.list` from a table. An agent not in it fails, as an older harness does. */
function answering(lists: Record<string, object>) {
	vi.stubGlobal(
		"fetch",
		vi.fn(async (path: string) => {
			const agent = decodeURIComponent(path.split("/")[3] ?? "");
			const list = lists[agent];
			if (list === undefined) return new Response(JSON.stringify({ error: { code: -32601, message: "unknown method" } }), { status: 404 });
			return new Response(JSON.stringify({ result: list }), { status: 200 });
		}),
	);
}

describe("supports", () => {
	it("counts unknown as yes, so a page keeps its controls while loading and on older harnesses", () => {
		expect(supports(undefined, "voice")).toBe(true);
		expect(supports({}, "voice")).toBe(true);
	});

	it("follows what a session declares", () => {
		expect(supports({ capabilities: ["steer"] }, "steer")).toBe(true);
		expect(supports({ capabilities: ["steer"] }, "voice")).toBe(false);
	});
});

describe("listAgents", () => {
	it("takes a gateway's list and default", async () => {
		answering({ assistant: { agents: [{ name: "assistant" }, { name: "sales", title: "Sales" }], defaultAgent: "sales" } });
		expect(await listAgents(["assistant"])).toEqual({ agents: [{ name: "assistant" }, { name: "sales", title: "Sales" }], defaultAgent: "sales" });
	});

	it("merges harnesses that each answer for themselves", async () => {
		answering({ assistant: { agents: [{ name: "assistant" }] }, sales: { agents: [{ name: "sales" }] } });
		expect((await listAgents(["assistant", "sales"])).agents.map((agent) => agent.name)).toEqual(["assistant", "sales"]);
	});

	it("keeps a configured agent that can't answer yet", async () => {
		answering({});
		expect(await listAgents(["assistant"])).toEqual({ agents: [{ name: "assistant" }] });
	});

	it("treats an empty default as none, for a tenant with nothing allowed", async () => {
		answering({ assistant: { agents: [], defaultAgent: "" } });
		expect(await listAgents(["assistant"])).toEqual({ agents: [] });
	});
});

describe("conversation titles and the history", () => {
	const session = (change: Partial<SessionInfo> = {}): SessionInfo => ({ sessionId: "ti.r0.1", profile: "chat", createdAt: 0, lastActiveAt: 0, busy: false, ...change });
	it("titles from the first non-blank line, cut to 60 characters", () => {
		expect(titleOf("\n  How many tasks?  \nPer status")).toBe("How many tasks?");
		expect(titleOf("   ")).toBe("");
		const cut = titleOf("x".repeat(80));
		expect([...cut]).toHaveLength(60);
		expect(cut.endsWith("…")).toBe(true);
		expect([...titleOf("汉".repeat(70))]).toHaveLength(60);
	});
	it("reads a blank title as none", () => {
		expect(sessionTitle(session({ metadata: { title: "  " } }))).toBeUndefined();
		expect(sessionTitle(session())).toBeUndefined();
		expect(sessionTitle(session({ metadata: { title: " Refund limit " } }))).toBe("Refund limit");
	});
	it("leaves out a conversation nothing was sent to, unless it's open, busy or new", () => {
		const now = 1_000_000_000;
		const old = session({ empty: true, createdAt: now - EMPTY_KEPT_MS - 1 });
		expect(inHistory(old, undefined, now)).toBe(false);
		expect(inHistory(old, "ti.r0.1", now)).toBe(true);
		expect(inHistory({ ...old, busy: true }, undefined, now)).toBe(true);
		expect(inHistory(session({ empty: true, createdAt: now - 60_000 }), undefined, now)).toBe(true);
		expect(inHistory(session({ createdAt: 0 }), undefined, now)).toBe(true);
	});
});
