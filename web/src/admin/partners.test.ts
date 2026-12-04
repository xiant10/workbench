import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { listAdapters, PartnerError, partnerChange, sendPartnerChange, stepUpFor, takePendingChange } from "./api.ts";

/** A fake auth-server behind Workbench's /api/org proxy: each call answers the next reply. */
function fake(...replies: { status: number; body?: unknown }[]) {
	const calls: { url: string; method: string; body: unknown }[] = [];
	vi.stubGlobal(
		"fetch",
		vi.fn(async (url: string, init: RequestInit = {}) => {
			calls.push({ url, method: init.method ?? "GET", body: init.body === undefined ? undefined : JSON.parse(String(init.body)) });
			const reply = replies.shift() ?? { status: 200, body: {} };
			return new Response(reply.status === 204 ? null : JSON.stringify(reply.body ?? {}), { status: reply.status, headers: { "content-type": "application/json" } });
		}),
	);
	return calls;
}

class MemoryStorage {
	private items = new Map<string, string>();
	getItem(key: string) {
		return this.items.get(key) ?? null;
	}
	setItem(key: string, value: string) {
		this.items.set(key, value);
	}
	removeItem(key: string) {
		this.items.delete(key);
	}
}

beforeEach(() => {
	vi.stubGlobal("sessionStorage", new MemoryStorage());
	vi.stubGlobal("window", { location: { assign: vi.fn() } });
});
afterEach(() => vi.unstubAllGlobals());

describe("partner sign-in calls", () => {
	it("reads a 404 for the adapters as partner sign-in being off", async () => {
		fake({ status: 404, body: { error: "not_found" } });
		expect(await listAdapters("ten_1")).toBeUndefined();
	});

	it("lists the adapters auth-server describes, an unknown one included", async () => {
		const calls = fake({ status: 200, body: { adapters: [{ kind: "oidc", settings: [] }, { kind: "saml-next", settings: [{ name: "a" }, { name: "b" }] }] } });
		const adapters = await listAdapters("ten_1");
		expect(adapters?.map((adapter) => adapter.kind)).toEqual(["oidc", "saml-next"]);
		expect(calls[0]?.url).toBe("/api/org/ten_1/partner-adapters");
	});

	it("other failures aren't read as off", async () => {
		fake({ status: 503, body: { error: "unavailable" } });
		await expect(listAdapters("ten_1")).rejects.toThrow();
	});

	it("names the setting a refusal is about", async () => {
		fake({ status: 400, body: { error: "invalid_request", error_description: "a URL with no query", setting: "settings.issuer" } });
		const error = await sendPartnerChange(partnerChange("ten_1", "create", { input: { name: "Portal", adapter: "oidc" } })).catch((caught: unknown) => caught);
		expect(error).toBeInstanceOf(PartnerError);
		expect((error as PartnerError).setting).toBe("settings.issuer");
		expect((error as PartnerError).message).toBe("a URL with no query");
	});

	it("builds each change's request", () => {
		expect(partnerChange("ten_1", "update", { id: "prt_1", input: { status: "disabled" } })).toEqual({ tenant: "ten_1", method: "PATCH", path: "/api/org/ten_1/partners/prt_1", body: { status: "disabled" } });
		expect(partnerChange("ten_1", "link", { id: "prt_1", subject: "k-1001", user: "usr_1" })).toEqual({
			tenant: "ten_1",
			method: "POST",
			path: "/api/org/ten_1/partners/prt_1/links",
			body: { subject: "k-1001", user_id: "usr_1" },
		});
		expect(partnerChange("ten_1", "unlink", { id: "prt_1", subject: "a/b" }).path).toBe("/api/org/ten_1/partners/prt_1/links/a%2Fb");
	});

	it("keeps a change across a step-up, and sends it once, only for its tenant", async () => {
		const change = partnerChange("ten_1", "create", { input: { name: "Portal" } });
		stepUpFor(change, "/t/ten_1/admin?tab=partners");
		expect(window.location.assign).toHaveBeenCalledWith("/auth/login?stepup=1&next=%2Ft%2Ften_1%2Fadmin%3Ftab%3Dpartners");
		expect(takePendingChange("ten_2")).toBeUndefined();
		stepUpFor(change, "/");
		expect(takePendingChange("ten_1")).toEqual(change);
		expect(takePendingChange("ten_1")).toBeUndefined();
		const calls = fake({ status: 201, body: { id: "prt_1" } });
		await sendPartnerChange(change);
		expect(calls).toEqual([{ url: "/api/org/ten_1/partners", method: "POST", body: { name: "Portal" } }]);
	});
});
