import { expect, type Page, test } from "@playwright/test";
import { mock } from "./fixtures.ts";

// The knowledge page's 搜索索引 view, against a fake t10-knowledge behind /api/modules/knowledge.

type Fake = { available: boolean; enabled: boolean; waiting: number; puts: boolean[]; docIndex?: unknown };

async function knowledge(page: Page, role: "admin" | "member", fake: Fake) {
	await mock(page);
	await page.route("**/api/me", (r) =>
		r.fulfill({ json: { user_id: "u1", display_name: "Sam", active_tenant: "demo", tenants: [{ id: "demo", name: "Demo", role }] } }),
	);
	await page.route("**/api/config", (r) =>
		r.fulfill({ json: { agents: ["assistant"], profiles: ["chat"], modules: [{ id: "knowledge", api_version: 1 }], unavailable_modules: [], voice: false, account_url: "/account" } }),
	);
	await page.route("**/api/modules/knowledge/**", async (r) => {
		const path = new URL(r.request().url()).pathname.replace("/api/modules/knowledge", "");
		if (path === "/admin/index-status")
			return r.fulfill({
				json: {
					versions: 2,
					words: { ready: 2, waiting: 0 },
					enrichment: {
						available: fake.available,
						enabled: fake.enabled,
						model: "fast",
						passages: { ready: 10, waiting: fake.waiting, failed: 0 },
						partial_versions: 0,
						failures: fake.waiting ? [{ code: "enrichment_quota", count: 1 }] : [],
					},
				},
			});
		if (path === "/admin/settings" && r.request().method() === "PUT") {
			const on = r.request().postDataJSON().enrichment as boolean;
			fake.puts.push(on);
			fake.enabled = on;
			fake.waiting = on ? 4 : 0;
			return r.fulfill({ json: { enrichment: on, enrichment_available: true, enrichment_model: "fast" } });
		}
		if (path === "/bases") return r.fulfill({ json: { bases: [{ id: "kb_company", title: "Company" }] } });
		if (path.endsWith("/collections")) return r.fulfill({ json: { collections: [] } });
		if (path.endsWith("/documents"))
			return r.fulfill({
				json: {
					documents: [
						{ id: "d1", base_id: "kb_company", title: "Handbook", state: "active", revision: 1, published_version: 1, latest_version: 1, processing: "ready", updated_at: "2026-12-06T00:00:00Z", index: fake.docIndex },
					],
				},
			});
		return r.fulfill({ json: {} });
	});
	await page.goto("/t/demo/knowledge");
}

const nav = (page: Page) => page.getByRole("navigation", { name: "Knowledge library" });

test("a words-only deployment shows word search and no switch", async ({ page }) => {
	await knowledge(page, "admin", { available: false, enabled: false, waiting: 0, puts: [] });
	await nav(page).getByRole("button", { name: "Search index" }).click();
	await expect(page.getByRole("heading", { name: "Search index" })).toBeVisible();
	await expect(page.getByText("2 of 2 versions ready")).toBeVisible();
	await expect(page.getByText("This deployment has no AI model for search terms. Word search still works.")).toBeVisible();
	await expect(page.getByRole("switch")).toHaveCount(0);
	await expect(page.getByText("This deployment has no embedding model", { exact: false })).toBeVisible();
});

test("turning AI search terms on asks first; cancelling sends nothing", async ({ page }) => {
	const fake: Fake = { available: true, enabled: false, waiting: 0, puts: [] };
	await knowledge(page, "admin", fake);
	await nav(page).getByRole("button", { name: "Search index" }).click();
	const toggle = page.getByRole("switch");
	await toggle.click();
	const dialog = page.getByRole("dialog");
	await expect(dialog).toContainText("model tokens");
	await dialog.getByRole("button", { name: "Cancel" }).click();
	expect(fake.puts).toEqual([]);
	await expect(toggle).not.toBeChecked();
	await toggle.click();
	await page.getByRole("dialog").getByRole("button", { name: "Turn on" }).click();
	await expect(toggle).toBeChecked();
	expect(fake.puts).toEqual([true]);
	await expect(page.getByText("4 waiting")).toBeVisible();
	await expect(page.getByText("The model quota is used up. It tries again in an hour.")).toBeVisible();
	await page.screenshot({ path: "test-results/knowledge-index.png", fullPage: true });
	// The waiting count refreshes on its own.
	fake.waiting = 0;
	await expect(page.getByText("4 waiting")).toHaveCount(0, { timeout: 8000 });
	// Off needs no confirmation.
	await toggle.click();
	await expect(toggle).not.toBeChecked();
	expect(fake.puts).toEqual([true, false]);
});

test("the list marks only waiting or failed parts", async ({ page }) => {
	const ready = { state: "ready" };
	await knowledge(page, "admin", { available: true, enabled: true, waiting: 0, puts: [], docIndex: { version: 1, words: ready, enrichment: { state: "failed", code: "enrichment_bad_answer" }, vectors: { state: "off" } } });
	await expect(page.getByText("AI search terms failed")).toBeVisible();
});

test("members have no search index entry", async ({ page }) => {
	await knowledge(page, "member", { available: true, enabled: true, waiting: 0, puts: [] });
	await expect(page.getByRole("heading", { name: "Handbook" }).or(page.getByText("Handbook"))).toBeVisible();
	await expect(nav(page).getByRole("button", { name: "Search index" })).toHaveCount(0);
});
