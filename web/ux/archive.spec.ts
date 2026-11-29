import { expect, type Page, test } from "@playwright/test";

// The session archive's screens, against mocked APIs: a conversation whose replica was removed, Administration's Data
// tab, and export in Settings. contracts/sessions/ in the workspace is what they speak.

type Calls = { creates: Record<string, unknown>[]; prompts: { session: string; params: Record<string, unknown> }[]; retention: Record<string, unknown>[]; deletions: Record<string, unknown>[]; exports: Record<string, unknown>[] };

async function mock(page: Page, role: "member" | "admin" = "member"): Promise<Calls> {
	const calls: Calls = { creates: [], prompts: [], retention: [], deletions: [], exports: [] };
	await page.route("**/api/**", async (route) => {
		const request = route.request();
		const url = new URL(request.url());
		const path = url.pathname;
		const json = (body: unknown, status = 200) => route.fulfill({ status, json: body });
		if (path === "/api/me") return json({ user_id: "usr_a", display_name: "Alice", active_tenant: "demo", tenants: [{ id: "demo", name: "Demo", role }] });
		if (path === "/api/config") return json({ agents: ["assistant"], profiles: ["chat"], modules: [{ id: "sessions", api_version: 1, features: [] }], unavailable_modules: [], voice: false, account_url: "/account" });
		if (path.endsWith("/notifications")) return json({ notifications: [], cursor: "" });
		if (path === "/api/org/demo/members") return json({ members: [{ user_id: "usr_b", name: "bob", display_name: "Bob", role: "member", status: "active", user_status: "active" }] });
		if (path === "/api/modules/sessions/me/sessions/assistant.r1.4") return json({ session: "assistant.r1.4", agent: "assistant", title: "Plans", detached: true, last_active_at: "2026-11-01T10:00:00Z" });
		if (path === "/api/modules/sessions/me/sessions/assistant.r1.4/messages")
			return json({ messages: [{ id: "m1", role: "user", text: "Which plan did we pick?" }, { id: "m2", role: "assistant", text: "We picked the **blue plan**." }] });
		if (path === "/api/modules/sessions/admin/retention") {
			if (request.method() === "GET") return json({ days: null });
			const body = request.postDataJSON() as Record<string, unknown>;
			calls.retention.push(body);
			if (body.confirm === undefined) return json({ error: "confirm_required", message: "confirm", would_delete: 3 }, 409);
			return json({ days: body.days });
		}
		if (path === "/api/modules/sessions/admin/holds") return json({ holds: [] });
		if (path === "/api/modules/sessions/admin/deletions") {
			if (request.method() === "GET") return json({ deletions: [{ id: "del_1", scope: "owner", owner: "usr_b", reason: "left", requested_by: "usr_a", requested_at: "2026-11-28T10:00:00Z", pending: ["assistant.r0"] }] });
			calls.deletions.push(request.postDataJSON() as Record<string, unknown>);
			return json({ id: "del_2" }, 201);
		}
		if (path === "/api/modules/sessions/admin/export") {
			calls.exports.push(request.postDataJSON() as Record<string, unknown>);
			return route.fulfill({ status: 200, contentType: "application/x-ndjson", headers: { "content-disposition": 'attachment; filename="conversations-usr_b.jsonl"' }, body: '{"session":"assistant.r0.1"}\n' });
		}
		if (path.includes("/agents/")) {
			const session = request.headers()["agent-session-id"];
			const detached = { error: "session_detached", message: "This conversation's replica was removed; continue it in a new session.", agent: "assistant" };
			if (request.method() === "GET") {
				if (session === "assistant.r1.4") return json(detached, 410);
				return route.fulfill({ contentType: "text/event-stream", body: 'data: {"params":{"type":"snapshot","busy":false,"inbox":[],"tasks":[]}}\n\n' });
			}
			const body = request.postDataJSON() as { id: number; method: string; params: Record<string, unknown> };
			if (session === "assistant.r1.4") return json(detached, 410);
			let value: unknown = {};
			switch (body.method) {
				case "agents.list": value = { agents: [{ name: "assistant", title: "Assistant" }] }; break;
				case "session.list": value = { sessions: [{ sessionId: "assistant.r1.4", detached: true, capabilities: [], createdAt: 1, lastActiveAt: 2, metadata: { title: "Plans" } }] }; break;
				case "skills.list": value = { skills: [] }; break;
				case "session.create": calls.creates.push(body.params); value = { sessionId: "assistant.r0.9" }; break;
				case "session.prompt": calls.prompts.push({ session: session ?? "", params: body.params }); value = { accepted: true }; break;
				case "session.get": value = { sessionId: session, usage: {}, tasks: [], parked: 0, capabilities: [] }; break;
				case "session.messages": value = { messages: [] }; break;
			}
			return json({ jsonrpc: "2.0", id: body.id, result: value });
		}
		return json({});
	});
	return calls;
}

test("Typing into a detached conversation continues it, then sends the message there", async ({ page }) => {
	const calls = await mock(page);
	await page.goto("/t/demo/c/assistant.r1.4");
	const kept = page.getByTestId("detached-conversation");
	await expect(kept.getByRole("heading", { name: "Plans" })).toBeVisible();
	await expect(kept.getByText("Which plan did we pick?")).toBeVisible();
	await expect(kept.locator("strong", { hasText: "blue plan" })).toBeVisible();
	await expect(kept.getByRole("button", { name: "Continue conversation" })).toBeVisible();
	await kept.getByLabel("Message").fill("Then let's start it on Monday.");
	await kept.getByRole("button", { name: "Send" }).click();
	await expect(page).toHaveURL(/\/c\/assistant\.r0\.9$/);
	expect(calls.creates).toEqual([{ continuesFrom: "assistant.r1.4", metadata: { title: "Plans" } }]);
	expect(calls.prompts).toHaveLength(1);
	expect(calls.prompts[0]).toMatchObject({ session: "assistant.r0.9", params: { input: [{ type: "text", text: "Then let's start it on Monday." }] } });
});

test("Data: shortening retention is confirmed, a member's conversations are exported and deleted with a reason", async ({ page }) => {
	const calls = await mock(page, "admin");
	await page.goto("/t/demo/admin?tab=data");
	const retention = page.getByTestId("data-retention");
	await expect(retention.getByLabel("Keep conversations")).toBeDisabled();
	await retention.getByLabel("Reason").fill("company policy");
	await retention.getByLabel("Keep conversations").selectOption("30");
	await expect(page.getByText("3 conversations are older than this and will be deleted from the archive and every server.")).toBeVisible();
	await page.getByRole("button", { name: "Delete", exact: true }).click();
	await expect.poll(() => calls.retention.length).toBe(2);
	expect(calls.retention[1]).toEqual({ days: 30, reason: "company policy", confirm: 3 });

	const memberCard = page.getByTestId("data-member");
	await memberCard.getByLabel("Member").selectOption("usr_b");
	const download = page.waitForEvent("download");
	await memberCard.getByRole("button", { name: "Export" }).click();
	expect((await download).suggestedFilename()).toBe("conversations-usr_b.jsonl");
	expect(calls.exports).toEqual([{ member: "usr_b", reason: "company policy" }]);
	await memberCard.getByRole("button", { name: "Delete conversations" }).click();
	await page.getByRole("button", { name: "Delete", exact: true }).click();
	await expect.poll(() => calls.deletions.length).toBe(1);
	expect(calls.deletions[0]).toEqual({ member: "usr_b", reason: "company policy" });
	await expect(page.getByTestId("data-deletions")).toContainText("Pending on 1 servers");
});

test("Settings offers a download of my own conversations", async ({ page }) => {
	await mock(page);
	await page.goto("/t/demo/settings");
	const link = page.getByTestId("settings-export").getByRole("link", { name: "Download" });
	await expect(link).toHaveAttribute("href", "/api/modules/sessions/me/export");
});
