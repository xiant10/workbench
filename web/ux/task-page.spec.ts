import { expect, type Page, test } from "@playwright/test";
import { mock } from "./fixtures.ts";

// A work group task's page (workbench/task-page), against a fake collab: the sdlc workflow Build → Review → Test →
// Approve, where Review and Test send changes back to Build. Felix, signed in, is a member.

const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();
const stages = [
	{ id: "build", name: "Build", holders: ["acc_builder"], holder: "acc_builder" },
	{ id: "review", name: "Review", holders: ["acc_reviewer"], holder: "acc_reviewer", on_changes: "build" },
	{ id: "test", name: "Test", holders: ["acc_tester"], holder: "acc_tester", on_changes: "build" },
	{ id: "approve", name: "Approve", holders: ["u1"], holder: "u1" },
];
const workflow = { work_group_id: "wg1", version: 1, stages, rounds: 3, lead: "u1", auto_start: true, updated_by: "u1", updated_at: ago(600) };
const can = { edit: true, cancel: true, claim: false, send: true, delete: true, manage_people: true };
const base = { status: "doing", priority: "normal", due_at: null, creator_id: "u1", work_group_id: "wg1", version: 3, created_at: ago(600), updated_at: ago(60), can, pending_offers: [], working: [], links: [], questions: [], collaborators: [] };
const at = (stage: number, rest: Record<string, unknown> = {}) => ({ ...base, id: `wi_${stages[stage]?.id}`, title: `Fix sum() at ${stages[stage]?.name}`, description: "sum() is wrong. `node test.js` fails.", owners: ["u1"], stage: stages[stage]?.id, workflow: { workflow, stage: stages[stage], pass: stage === 3 ? { done: true } : { name: stages[stage + 1]?.name }, rounds: 0 }, ...rest });

const handoffs = [
	{ id: "h1", from_stage: "build", to_stage: "review", result: "pass", round: 0, by: "acc_builder", to: "acc_reviewer", note: "Fixed the off-by-one.", output: {}, at: ago(50) },
	{ id: "h2", from_stage: "review", to_stage: "test", result: "pass", round: 0, by: "acc_reviewer", to: "acc_tester", note: "Looks right.", output: {}, at: ago(40) },
	{ id: "h3", from_stage: "test", to_stage: "approve", result: "pass", round: 0, by: "acc_tester", to: "u1", note: "Tests pass.", output: { summary: "node test.js prints ok" }, at: ago(30) },
];
const ev = (id: string, actor: string, kind: string, minutes: number, detail: Record<string, unknown> = {}) => ({ id, item_id: "wi_approve", actor_user_id: actor, kind, at: ago(minutes), detail });
// Newest first, as Workbench asks collab for them.
const events = [
	ev("e4", "acc_tester", "workflow.moved", 30, { from_stage: "test", to_stage: "approve", to: "u1", result: "pass", handoff_id: "h3" }),
	ev("e3", "acc_reviewer", "workflow.moved", 40, { from_stage: "review", to_stage: "test", to: "acc_tester", result: "pass", handoff_id: "h2" }),
	ev("e2", "acc_builder", "workflow.moved", 50, { from_stage: "build", to_stage: "review", to: "acc_reviewer", result: "pass", handoff_id: "h1" }),
	ev("e1", "u1", "item.created", 600),
];

async function collab(page: Page, items: Record<string, Record<string, unknown>>) {
	await mock(page);
	const claims: string[] = [];
	await page.route(
		(url) => url.pathname.startsWith("/api/modules/collab/"),
		async (route) => {
			const url = new URL(route.request().url());
			const path = url.pathname.replace("/api/modules/collab", "");
			const item = path.match(/^\/work-items\/([^/]+)/)?.[1] ?? "";
			if (path === `/work-items/${item}` && items[item] !== undefined) return route.fulfill({ json: items[item] });
			if (path === `/work-items/${item}/claim`) {
				claims.push(item);
				items[item] = { ...items[item], owners: ["u1"], can: { ...can, claim: false }, version: 4 };
				return route.fulfill({ json: items[item] });
			}
			if (path === `/work-items/${item}/events`) return route.fulfill({ json: { events: item === "wi_approve" ? events : [], next_cursor: "" } });
			if (path === `/work-items/${item}/comments`) return route.fulfill({ json: { comments: [], next_cursor: "" } });
			if (path === `/work-items/${item}/handoffs`) return route.fulfill({ json: { handoffs: item === "wi_approve" ? handoffs : [] } });
			if (path === `/work-items/${item}/questions`) return route.fulfill({ json: { questions: [] } });
			if (path === "/work-groups/wg1") return route.fulfill({ json: { id: "wg1", name: "Payments", members: [{ user_id: "u1", role: "member" }] } });
			if (path === "/people/names") return route.fulfill({ json: { people: [] } });
			if (path === "/people")
				return route.fulfill({
					json: {
						people: [
							{ user_id: "u1", display_name: "Felix", org_unit_id: "" },
							{ user_id: "acc_builder", display_name: "Builder", org_unit_id: "", agent: true },
							{ user_id: "acc_reviewer", display_name: "Reviewer", org_unit_id: "", agent: true },
							{ user_id: "acc_tester", display_name: "Tester", org_unit_id: "", agent: true },
						],
					},
				});
			return route.fallback();
		},
	);
	return claims;
}

test("the title comes first, and the current stage is the one filled and tagged Now", async ({ page }) => {
	await collab(page, { wi_build: at(0) });
	await page.setViewportSize({ width: 1440, height: 1000 });
	await page.goto("/t/demo/tasks/wi_build");
	const title = await page.getByRole("textbox", { name: "Title", exact: true }).boundingBox();
	const card = await page.locator(".task-workflow").boundingBox();
	expect(title !== null && card !== null && title.y < card.y).toBe(true);

	const current = page.locator(".task-workflow .flow-node.current");
	await expect(current).toHaveCount(1);
	await expect(current).toContainText("Build");
	await expect(current).toContainText("Now");
	// Filled: its background is the accent, not the page's surface.
	const fill = await current.evaluate((node) => getComputedStyle(node).backgroundColor);
	const surface = await page.locator(".task-workflow").evaluate((node) => getComputedStyle(node).backgroundColor);
	expect(fill).not.toBe(surface);
	await expect(page.locator(".task-workflow .flow-node.ahead")).toHaveCount(3);
});

test("passed stages show their check, and only the current stage's way back is drawn", async ({ page }) => {
	await collab(page, { wi_review: at(1), wi_approve: at(3) });
	await page.setViewportSize({ width: 1440, height: 1000 });
	await page.goto("/t/demo/tasks/wi_review");
	await expect(page.locator(".task-workflow .flow-back")).toHaveCount(1);
	await expect(page.locator(".task-workflow .flow-back")).toContainText("Review");

	await page.goto("/t/demo/tasks/wi_approve");
	await expect(page.locator(".task-workflow .flow-node.passed")).toHaveCount(3);
	await expect(page.locator(".task-workflow .flow-back")).toHaveCount(0);
});

test("a stage nobody holds says so, with Claim", async ({ page }) => {
	const claims = await collab(page, { wi_build: at(0, { owners: [], can: { ...can, claim: true } }) });
	await page.goto("/t/demo/tasks/wi_build");
	const banner = page.locator(".stage-now");
	await expect(banner).toContainText("Nobody holds Build");
	await expect(banner).not.toContainText("Builder");
	await expect(page.locator(".task-workflow .flow-node.current")).toContainText("No holder yet");
	await banner.getByRole("button", { name: "Claim" }).click();
	await expect(banner).toContainText("Felix");
	await expect(banner).not.toContainText("Nobody holds");
	expect(claims).toEqual(["wi_build"]);
});

test("the stage card says the latest hand-off in one line, and shows it in Activity", async ({ page }) => {
	await collab(page, { wi_approve: at(3) });
	await page.setViewportSize({ width: 1440, height: 900 });
	await page.goto("/t/demo/tasks/wi_approve");
	const line = page.locator(".task-workflow .task-handoff-line");
	await expect(line).toContainText("Tester");
	await expect(line).toContainText("passed Test");
	await expect(line).toContainText("30 minutes ago");
	await expect(page.locator(".task-workflow")).not.toContainText("Tests pass.");
	await expect(page.locator(".task-workflow")).not.toContainText("What earlier stages");
	await expect(page.locator(".task-side")).not.toContainText("It moves on when");

	await line.getByRole("button", { name: "Show in Activity" }).click();
	const entry = page.locator('[data-handoff="h3"]');
	await expect(entry).toHaveClass(/flash/);
	await expect(entry).toBeInViewport();
	await expect(entry).toContainText("Tests pass.");
});

test("the description reads as text, and its editor changes it in place", async ({ page }) => {
	await collab(page, { wi_build: at(0) });
	await page.goto("/t/demo/tasks/wi_build");
	const description = page.locator(".task-description");
	await expect(description.locator("code")).toHaveText("node test.js");
	await expect(description).not.toContainText("`");
	// Nothing to save yet: the bar says nothing about saving.
	await expect(page.getByRole("button", { name: "Save", exact: true })).toHaveCount(0);
	await expect(page.locator(".draft-status")).toHaveCount(0);

	await description.getByText("sum() is wrong.").click();
	const box = page.getByRole("textbox", { name: "Description", exact: true });
	await box.fill("sum() is wrong. **Fixed** in review.");
	await box.blur();
	await expect(description.locator("strong")).toHaveText("Fixed");
	await expect(page.getByText("Unsaved changes · Draft kept on this device")).toBeVisible();
	await expect(page.getByRole("button", { name: "Save", exact: true })).toBeVisible();
});

test("no due date reads as such, and Set a date picks one", async ({ page }) => {
	await collab(page, { wi_build: at(0) });
	await page.goto("/t/demo/tasks/wi_build");
	const side = page.locator(".task-side");
	await expect(side).toContainText("No due date");
	await side.getByRole("button", { name: "Set a date" }).click();
	await side.locator('input[type="date"]').fill("2026-12-20");
	await expect(side.locator('input[type="date"]')).toHaveValue("2026-12-20");
	await expect(page.getByRole("button", { name: "Save", exact: true })).toBeVisible();
	await side.getByRole("button", { name: "Clear due date" }).click();
	await expect(side).toContainText("No due date");
});

test("a phone shows the stages top to bottom, with no sideways scroll", async ({ page }) => {
	await collab(page, { wi_build: at(0) });
	await page.setViewportSize({ width: 390, height: 844 });
	await page.goto("/t/demo/tasks/wi_build");
	const steps = page.locator(".task-workflow .stage-steps");
	await expect(steps).toBeVisible();
	await expect(page.locator(".task-workflow .flow")).toBeHidden();
	await expect(steps.locator(".stage-step")).toHaveCount(4);
	await expect(steps.locator(".stage-step.current")).toContainText("Build");
	await expect(steps.locator(".stage-step.current")).toContainText("Now");
	expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
});
