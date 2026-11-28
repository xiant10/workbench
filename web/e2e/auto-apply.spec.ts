import { expect, test, type Page } from "@playwright/test";

// Letting the assistant act without asking: a switch per module in Settings, and what it did under "Done for you",
// with Undo only where it can be undone. Everything under /api is mocked. Collab lists auto_apply, so its entries come
// from GET /v1/done; property lists only ontology, so it gets no switch and only its undoable entries show.
const now = Date.now();
const iso = (minutes: number) => new Date(now - minutes * 60_000).toISOString();
const descriptor = (module: string, actions: Record<string, unknown>) => ({
	module, version: 1, object_types: { work_item: { label: "Task", label_zh: "任务", title: "title", implements: [], properties: {}, links: {} } },
	action_types: actions, restricted: [], interfaces: [], events: {}, tenant: { revision: 1 },
});
const comment = { label: "Comment", label_zh: "评论", on: "work_item", permission: "work:write", idempotent: false, undo: false, agent: "propose", params: { body: { type: "text", name: "Comment" } } };
const create = { label: "New task", label_zh: "新建任务", permission: "work:write", idempotent: true, undo: true, undo_window: 86400, agent: "undoable", params: { title: { type: "string", name: "Title" } } };

type State = { language?: "en" | "zh-Hans"; chosen: string[]; saved: string[][] };

async function open(page: Page, path: string, state: State) {
	await page.route("**/auth/session", (route) => route.fulfill({ status: 200, contentType: "application/json", body: "{}" }));
	await page.route("**/api/**", (route) => {
		const request = route.request();
		const { pathname } = new URL(request.url());
		const json = (body: unknown, status = 200) => route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
		if (pathname === "/api/me") return json({ user_id: "usr_a", display_name: "Wei", sign_in_name: "wei", active_tenant: "ten_a", tenants: [{ id: "ten_a", name: "Acme", role: "member" }] });
		if (pathname === "/api/config") {
			return json({
				agents: ["assistant"], profiles: ["chat"], voice: false, account_url: "http://auth.test/v1/account", unavailable_modules: [],
				modules: [
					{ id: "collab", api_version: 1, features: ["attention", "ontology", "auto_apply"], action_prefix: "work" },
					{ id: "property", api_version: 1, features: ["ontology"], action_prefix: "property" },
				],
			});
		}
		if (pathname === "/api/preferences") return json({ language: state.language ?? "en", languages: ["en", "zh-Hans"] });
		if (pathname === "/api/auto-apply") {
			if (request.method() === "PUT") {
				state.chosen = (request.postDataJSON() as { modules: string[] }).modules;
				state.saved.push(state.chosen);
			}
			return json({ modules: state.chosen });
		}
		if (pathname === "/api/modules/collab/v1/module") return json({ id: "collab", api_version: 1, features: ["ontology", "auto_apply"], action_prefix: "work" });
		if (pathname === "/api/modules/collab/v1/ontology") return json(descriptor("collab", { "work_item.comment": comment, "work_item.create": create }));
		if (pathname === "/api/modules/collab/v1/proposals") return json({ proposals: [] });
		if (pathname === "/api/modules/collab/v1/done") {
			return json({
				done: [
					{ id: "done_2", action: "work_item.comment", object: "collab:work_item:wi_1", agent: "svc_agent-ti", created_at: iso(2) },
					{ id: "done_1", action: "work_item.create", object: "collab:work_item:wi_7", agent: "svc_agent-ti", created_at: iso(5), undo_id: "undo_1", undo_expires_at: iso(-24 * 60) },
				],
			});
		}
		if (pathname === "/api/modules/collab/v1/undo") return json({ error: "not_asked" }, 500);
		if (pathname === "/api/modules/collab/v1/objects/resolve") {
			return json({
				objects: [
					{ ref: "collab:work_item:wi_1", type: "work_item", title: "Quote for Contoso", actions: [] },
					{ ref: "collab:work_item:wi_7", type: "work_item", title: "Book the venue", actions: [] },
				],
			});
		}
		if (pathname === "/api/modules/property/v1/module") return json({ id: "property", api_version: 1, features: ["ontology"] });
		if (pathname === "/api/modules/property/v1/ontology") return json(descriptor("property", {}));
		if (pathname === "/api/modules/property/v1/proposals") return json({ proposals: [] });
		if (pathname === "/api/modules/property/v1/undo") return json({ undo: [] });
		if (pathname.endsWith("/notifications")) return json({ notifications: [], cursor: "" });
		if (pathname.startsWith("/api/modules/")) return json({ items: [], people: [], units: [], comments: [], events: [], offers: [], approvals: [], automations: [] });
		const method = request.headers()["agent-method"];
		return json({ jsonrpc: "2.0", id: 1, result: method === "agents.list" ? { agents: [{ name: "assistant" }] } : method === "session.list" ? { sessions: [] } : {} });
	});
	await page.goto(path);
}

test("Settings offers a switch for each module that supports it, off until turned on", async ({ page }) => {
	const state: State = { chosen: [], saved: [] };
	await open(page, "/t/ten_a/settings", state);
	const section = page.getByTestId("settings-auto-apply");
	await expect(section.getByRole("heading", { name: "Let your assistant act without asking" })).toBeVisible();
	await expect(section.getByText("Only some can be undone.", { exact: false })).toBeVisible();
	const tasks = section.getByTestId("auto-apply-work");
	await expect(tasks).not.toBeChecked();
	await expect(section.getByTestId("auto-apply-property")).toHaveCount(0);
	await tasks.check();
	await expect(tasks).toBeChecked();
	expect(state.saved).toEqual([["work"]]);
	await page.reload();
	await expect(page.getByTestId("auto-apply-work")).toBeChecked();
	await page.getByTestId("auto-apply-work").uncheck();
	expect(state.saved).toEqual([["work"], []]);
});

test("Done for you shows what was applied without asking, with Undo only where it can be undone", async ({ page }) => {
	await open(page, "/t/ten_a/", { chosen: ["work"], saved: [] });
	const done = page.locator("section", { has: page.getByRole("heading", { name: "Done for you" }) });
	const applied = done.getByRole("article", { name: "Comment" });
	await expect(applied.getByRole("link", { name: "Task · Quote for Contoso" })).toBeVisible();
	await expect(applied.getByText("This can't be undone.")).toBeVisible();
	await expect(applied.getByRole("button", { name: "Undo" })).toHaveCount(0);
	const made = done.getByRole("article", { name: "New task" });
	await expect(made.getByText(/You can undo this until/)).toBeVisible();
	await expect(made.getByRole("button", { name: "Undo" })).toBeVisible();
});

test("the switch and Done for you read in Chinese", async ({ page }) => {
	await open(page, "/t/ten_a/settings", { chosen: [], saved: [], language: "zh-Hans" });
	await expect(page.getByRole("heading", { name: "允许助手直接执行，无需确认" })).toBeVisible();
	await expect(page.getByTestId("settings-auto-apply").getByText("任务", { exact: true })).toBeVisible();
	await page.goto("/t/ten_a/");
	const done = page.locator("section", { has: page.getByRole("heading", { name: "已为您完成" }) });
	await expect(done.getByRole("article", { name: "评论" }).getByText("此项无法撤销。")).toBeVisible();
});
