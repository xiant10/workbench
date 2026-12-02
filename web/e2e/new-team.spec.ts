import { expect, type Page, test } from "@playwright/test";
import { serve, World } from "./team-fake.ts";

// New work group from a template, on the Work groups page, against team-fake.ts: what a template makes, and finishing a team that failed part way.

/** Fills the steps up to Review; the software template's roles start beside the code, on Coder. */
async function fillSoftwareTeam(page: Page, name: string) {
	await page.goto("/t/ten_a/work-groups");
	await page.getByRole("button", { name: "From a template" }).click();
	const dialog = page.getByRole("dialog", { name: "New work group" });
	await dialog.getByLabel("Work group name").fill(name);
	await dialog.getByRole("button", { name: "Next" }).click();
	for (const role of ["builder", "reviewer", "tester"]) await expect(dialog.getByTestId(`team-role-${role}`).getByRole("radio", { name: /Coder/ })).toHaveAttribute("aria-checked", "true");
	await dialog.getByRole("button", { name: "Next" }).click();
	return dialog;
}

test("a tenant admin makes a Software delivery work group", async ({ page }) => {
	const w = new World();
	await serve(page, w);
	const dialog = await fillSoftwareTeam(page, "Payments");
	await expect(dialog.getByRole("list", { name: "Workflow" })).toContainText("Builder");
	await expect(dialog).toContainText("Next you connect runners for Builder, Reviewer, Tester.");
	await dialog.getByRole("button", { name: "Create work group" }).click();

	// Connect runners: one key each, one script, and each teammate turns connected when its runner calls in.
	const runners = page.getByRole("dialog", { name: "Connect runners" });
	await runners.getByLabel("Repository").fill("git@github.com:acme/payments.git");
	await runners.getByRole("button", { name: "Make runner keys" }).click();
	const script = runners.getByLabel("Script that starts the runners");
	for (const a of w.automations) await expect(script).toContainText(`T10_RUNNER_KEY=${w.runnerKeys[a.id]} t10-runner -repo payments-${a.name.split(" ")[0]?.toLowerCase()}`);
	await expect(script).toContainText('git clone "$REPO" payments-builder');
	for (const a of w.automations) w.runners[a.id] = 1;
	await expect(runners.getByTestId("runner-connected")).toHaveCount(3, { timeout: 10_000 });
	await runners.getByRole("button", { name: "Open the work group" }).click();
	await expect(page).toHaveURL(/\/work-groups\/lst_/);

	expect(w.lists).toHaveLength(1);
	const list = w.lists[0]!;
	expect(list.name).toBe("Payments");
	expect(w.teammates.map((t) => t.title)).toEqual(["Builder", "Reviewer", "Tester"]);
	const accounts = w.teammates.map((t) => t.account);
	expect(list.members.map((m) => m.user_id).sort()).toEqual(["usr_a", ...accounts].sort());
	for (const account of accounts) expect(w.intake[account]?.work_groups).toEqual([list.id]);
	expect(w.automations.map((a) => a.target)).toEqual(["external", "external", "external"]);
	for (const a of w.automations) expect(a.event_kinds).toContain("work.answered");
	expect(list.workflow?.stages.map((s) => s.name)).toEqual(["Build", "Review", "Test", "Approve"]);
	expect(list.workflow?.stages[0]?.holders).toEqual([accounts[0]]);
	expect(list.workflow?.stages[0]?.outputs?.properties.pull_request?.type).toBe("link");
	expect(list.workflow?.stages[0]?.outputs?.required).toEqual(["pull_request", "tests"]);
	expect(list.workflow?.stages[3]?.holders).toEqual(["usr_a"]);
	expect(list.charter?.text).toContain("Done means");
	await expect(page.getByRole("region", { name: "Board" })).toBeVisible();
	await page.getByRole("tab", { name: "Workflow and charter" }).click();
	await expect(page.locator("section.list-charter")).toContainText("Done means");
	await expect(page.getByRole("list", { name: "Workflow" })).toContainText("Build hands on: Pull request (required), Tests (required)");
});

test("a Blank work group has its people and no workflow", async ({ page }) => {
	const w = new World();
	await serve(page, w);
	await page.goto("/t/ten_a/work-groups");
	await page.getByRole("button", { name: "From a template" }).click();
	const dialog = page.getByRole("dialog", { name: "New work group" });
	await dialog.getByRole("radio", { name: /Blank/ }).click();
	await dialog.getByLabel("Work group name").fill("Ops");
	await dialog.getByRole("button", { name: "Next" }).click();
	await dialog.getByRole("button", { name: "Create work group" }).click();
	await expect(page).toHaveURL(/\/work-groups\/lst_/);
	expect(w.lists[0]?.workflow).toBeUndefined();
	expect(w.lists[0]?.charter).toBeUndefined();
	expect(w.teammates).toHaveLength(0);
});

test("From a template isn't offered to a member without the admin role", async ({ page }) => {
	const w = new World();
	w.role = "member";
	await serve(page, w);
	await page.goto("/t/ten_a/work-groups");
	await expect(page.getByRole("heading", { name: "Work groups" })).toBeVisible();
	await expect(page.getByRole("button", { name: "From a template" })).toHaveCount(0);
});

test("a work group whose workflow save failed is finished from its list", async ({ page }) => {
	const w = new World();
	w.failNext.add("PUT /workflow");
	await serve(page, w);
	const dialog = await fillSoftwareTeam(page, "Payments");
	await dialog.getByRole("button", { name: "Create work group" }).click();
	await expect(dialog.getByRole("alert")).toContainText("The work group was made in part");
	expect(w.lists[0]?.workflow).toBeUndefined();
	await dialog.getByRole("link", { name: "Open the work group to finish setup" }).click();

	const setup = page.getByTestId("team-setup");
	await expect(setup).toContainText("Missing: the workflow, the charter.");
	await setup.getByRole("button", { name: "Finish setup" }).click();
	await expect(setup).toHaveCount(0);
	expect(w.lists).toHaveLength(1);
	expect(w.teammates).toHaveLength(3);
	expect(w.lists[0]?.workflow?.stages).toHaveLength(4);
	expect(w.lists[0]?.charter).toBeDefined();
	// Again on a complete team, nothing changes and nothing is offered.
	await page.reload();
	await expect(page.getByTestId("team-setup")).toHaveCount(0);
});

test("a code role on an agent in t10 is warned, and a work group with no runners says its stages wait", async ({ page }) => {
	const w = new World();
	await serve(page, w);
	await page.goto("/t/ten_a/work-groups");
	await page.getByRole("button", { name: "From a template" }).click();
	const dialog = page.getByRole("dialog", { name: "New work group" });
	await dialog.getByLabel("Work group name").fill("Payments");
	await dialog.getByRole("button", { name: "Next" }).click();
	const reviewer = dialog.getByTestId("team-role-reviewer");
	await reviewer.getByRole("radio", { name: /Assistant/ }).click();
	await expect(reviewer.getByRole("note")).toContainText("an agent in t10 can't reach");
	await expect(dialog.getByTestId("team-role-builder").getByRole("note")).toHaveCount(0);
	await dialog.getByRole("button", { name: "Next" }).click();
	await expect(dialog).toContainText("Next you connect runners for Builder, Tester.");
	await dialog.getByRole("button", { name: "Create work group" }).click();
	const runners = page.getByRole("dialog", { name: "Connect runners" });
	await expect(runners.getByRole("list", { name: "Runners" }).getByRole("listitem")).toHaveCount(2);
	expect(w.automations.map((a) => a.target)).toEqual(["external", "session_per_ref", "external"]);
	await runners.getByRole("button", { name: "Do this later" }).click();
	await expect(page).toHaveURL(/\/work-groups\/lst_/);
	await expect(page.getByRole("region", { name: "Board" })).toContainText("No runner");
	const waiting = page.getByRole("status").filter({ hasText: "Tasks at Build, Test wait" });
	await expect(waiting).toContainText("work through a runner beside your code, and none is connected");
	await expect(waiting.getByRole("link", { name: /Connect .*runner/ })).toHaveCount(2);
});
