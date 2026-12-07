import { expect, type Page, test } from "@playwright/test";
import { mock } from "./fixtures.ts";

// A work group's People tab, against a fake collab whose members mostly have no display name.

const item = (id: string, title: string, owners: string[]) => ({
	id, title, description: "", status: owners.length ? "doing" : "todo", priority: "normal", due_at: null, creator_id: "usr_carol0001",
	work_group_id: "wg1", version: 1, owners, collaborators: [], created_at: "2026-12-06T00:00:00Z", updated_at: "2026-12-06T00:00:00Z",
});

async function workGroup(page: Page) {
	await mock(page);
	await page.route("**/api/modules/collab/**", (r) => {
		const path = new URL(r.request().url()).pathname.replace("/api/modules/collab", "");
		if (path === "/v1/work-groups/wg1" || path === "/work-groups/wg1")
			return r.fulfill({
				json: {
					id: "wg1", name: "Customer escalations",
					members: [
						{ user_id: "usr_carol0001", role: "owner", source: "manual" },
						{ user_id: "usr_bob00002", role: "member", source: "manual" },
						{ user_id: "usr_dave0003", role: "member", source: "manual" },
						{ user_id: "u1", role: "member", source: "manual" },
					],
					counts: { open: 3, members: 4 },
				},
			});
		if (path.endsWith("/people")) return r.fulfill({ json: { people: [{ user_id: "usr_carol0001", display_name: "", org_unit_id: "" }, { user_id: "usr_bob00002", display_name: "Bob Rivera", org_unit_id: "" }] } });
		if (path.endsWith("/work-items"))
			return r.fulfill({ json: { items: [item("i1", "Contoso: duplicate invoice charge", ["usr_carol0001"]), item("i2", "Northwind: sign-in loops", []), item("i3", "Globex: export missing a column", [])] } });
		return r.fulfill({ json: {} });
	});
	await page.goto("/t/demo/work-groups/wg1?view=people");
}

test("unnamed members get distinct stand-ins, and each member's work shows", async ({ page }) => {
	await workGroup(page);
	const people = page.getByRole("region", { name: "People" });
	await expect(people.getByText("3 open: 1 claimed, 2 waiting to be claimed.")).toBeVisible();
	await expect(people.getByText("Unnamed member 0001")).toBeVisible();
	await expect(people.getByText("Unnamed member 0003")).toBeVisible();
	await expect(people.getByText("Bob Rivera")).toBeVisible();
	await expect(people.getByText("Teammate", { exact: true })).toHaveCount(0);
	const carol = people.getByRole("listitem").filter({ hasText: "Unnamed member 0001" });
	await expect(carol.getByRole("link", { name: "Contoso: duplicate invoice charge" })).toBeVisible();
	await expect(people.getByRole("listitem").filter({ hasText: "Bob Rivera" })).toContainText("Nothing claimed");
	await page.getByRole("tab", { name: /Tasks/ }).click();
	await expect(page.getByRole("listitem").filter({ hasText: "Contoso" })).toContainText("Unnamed member 0001");
});
