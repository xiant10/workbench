import { expect, test } from "@playwright/test";
import { serve, World } from "./team-fake.ts";

// A workflow that branches either/or: drawn as a graph, a task on it, passing along a way, and setting ways in the editor.

const names = ["Triage", "Fix", "Design", "Build", "Review", "Ship"];

function team(w: World, branched = true) {
	const list = w.addList("Payments");
	list.workflow = {
		work_group_id: list.id, version: 1, rounds: 3, lead: "usr_a", auto_start: false, updated_by: "usr_a", updated_at: new Date().toISOString(),
		stages: names.map((name) => ({ id: `stg_${name.toLowerCase()}`, name, holders: ["usr_a"], holder: "usr_a" })),
	};
	const [triage, fix] = list.workflow.stages;
	if (branched && triage !== undefined && fix !== undefined) {
		triage.next = [{ stage: "stg_fix", when: "it's a bug" }, { stage: "stg_design", when: "it's a feature" }];
		fix.next = [{ stage: "stg_review" }];
	}
	return list;
}

test("a branching workflow is drawn as a graph, with each way labelled", async ({ page }) => {
	const w = new World();
	const list = team(w);
	await serve(page, w);
	await page.goto(`/t/ten_a/work-groups/${list.id}`);
	await page.getByRole("tab", { name: "Workflow and charter" }).click();
	const flow = page.locator(".flow.branched");
	await expect(flow).toBeVisible();
	const box = async (name: string) => (await flow.locator(`[data-flow="stg_${name}"]`).boundingBox())!;
	// Fix and Design share a column, in two rows; Review is to the right of both Fix and Build.
	const fix = await box("fix");
	const design = await box("design");
	expect(Math.abs(fix.x - design.x)).toBeLessThan(2);
	expect(design.y).toBeGreaterThan(fix.y + fix.height / 2);
	const review = await box("review");
	const build = await box("build");
	expect(review.x).toBeGreaterThan(build.x + build.width);
	await expect(flow.locator(".flow-way")).toHaveText(["it's a bug", "it's a feature"]);
	// One line into Fix and Design each, two into Review: Triage's two, Fix's, Design's, Build's, and the start and done.
	await expect(flow.locator(".flow-lines path")).toHaveCount(8);
});

test("a line workflow looks as before", async ({ page }) => {
	const w = new World();
	const list = team(w, false);
	await serve(page, w);
	await page.goto(`/t/ten_a/work-groups/${list.id}`);
	await page.getByRole("tab", { name: "Workflow and charter" }).click();
	await expect(page.locator(".flow")).toBeVisible();
	await expect(page.locator(".flow.branched")).toHaveCount(0);
	await expect(page.locator(".flow-arrow svg")).toHaveCount(names.length + 1);
	const tops = await page.locator(".flow-node").evaluateAll((nodes) => nodes.map((node) => Math.round(node.getBoundingClientRect().top)));
	expect(new Set(tops).size).toBe(1);
});

test("a task on a branching workflow shows its stage by the diagram's columns", async ({ page }) => {
	const w = new World();
	const list = team(w);
	const item = w.addItem("Refund export", list.id);
	item.stage = "stg_build";
	await serve(page, w);
	await page.goto(`/t/ten_a/tasks/${item.id}`);
	await expect(page.locator(".stage-now")).toContainText("Stage 3 of 5");
	await expect(page.locator(".stage-now")).toContainText("Build");
	const flow = page.locator(".task-workflow .flow");
	await expect(flow.locator(".flow-node.current")).toHaveCount(1);
	await expect(flow.locator('.flow-node.current[data-flow="stg_build"]')).toHaveCount(1);
	await expect(flow.locator(".flow-node.passed, .flow-node.ahead")).toHaveCount(0);
});

test("the holder passes along a way, and the history says which", async ({ page }) => {
	const w = new World();
	const list = team(w);
	const item = w.addItem("Refund export", list.id);
	item.stage = "stg_triage";
	await serve(page, w);
	await page.goto(`/t/ten_a/tasks/${item.id}`);
	const actions = page.locator(".task-workflow > .row-actions");
	await expect(actions.getByRole("button", { name: /^Pass to Fix/ })).toContainText("it's a bug");
	await actions.getByRole("button", { name: /^Pass to Design/ }).click();
	await expect.poll(() => item.stage).toBe("stg_design");
	expect(w.writes.at(-1)?.body).toMatchObject({ result: "pass", to: "stg_design" });
	await expect(page.locator(".stage-now")).toContainText("Design");
	await page.getByText("History").click();
	await expect(page.locator(".history")).toContainText("Triage → Design · it's a feature");
});

test("an owner adds the bug way in the editor, and the diagram shows the branch", async ({ page }) => {
	const w = new World();
	const list = team(w, false);
	await serve(page, w);
	await page.goto(`/t/ten_a/work-groups/${list.id}`);
	await page.getByRole("tab", { name: "Workflow and charter" }).click();
	await page.getByRole("button", { name: "Edit workflow" }).click();
	const dialog = page.getByRole("dialog");
	await dialog.getByRole("button", { name: "Edit Triage" }).click();
	await dialog.getByLabel("Where Triage goes on to").selectOption("ways");
	await dialog.getByLabel("Way 1 of Triage", { exact: true }).selectOption({ label: "Fix" });
	await dialog.getByLabel("When to take way 1 of Triage").fill("it's a bug");
	await dialog.getByRole("button", { name: "Add another way" }).click();
	await dialog.getByLabel("Way 2 of Triage", { exact: true }).selectOption({ label: "Design" });
	// Two ways, one without a when: a problem until it has one.
	await expect(dialog.getByRole("button", { name: "Save", exact: true })).toBeDisabled();
	await dialog.getByLabel("When to take way 2 of Triage").fill("it's a feature");
	// Fix still goes on to Design by order, which a bug shouldn't: send it to Review.
	await dialog.getByRole("button", { name: "Edit Fix" }).click();
	await dialog.getByLabel("Where Fix goes on to").selectOption("ways");
	await dialog.getByLabel("Way 1 of Fix", { exact: true }).selectOption({ label: "Review" });
	await expect(dialog.locator(".flow.branched .flow-way")).toHaveText(["it's a bug", "it's a feature"]);
	await dialog.getByRole("button", { name: "Save", exact: true }).click();
	await expect(dialog).toHaveCount(0);
	expect(list.workflow?.stages[0]?.next).toEqual([{ stage: "stg_fix", when: "it's a bug" }, { stage: "stg_design", when: "it's a feature" }]);
	expect(list.workflow?.stages[1]?.next).toEqual([{ stage: "stg_review" }]);
	await expect(page.locator(".flow.branched")).toBeVisible();
});

test("a stage nothing passes to is a problem before saving", async ({ page }) => {
	const w = new World();
	const list = w.addList("Payments");
	list.workflow = {
		work_group_id: list.id, version: 1, rounds: 3, lead: "usr_a", auto_start: false, updated_by: "usr_a", updated_at: new Date().toISOString(),
		stages: ["A", "B", "C"].map((name) => ({ id: `stg_${name.toLowerCase()}`, name, holders: ["usr_a"], holder: "usr_a" })),
	};
	await serve(page, w);
	await page.goto(`/t/ten_a/work-groups/${list.id}`);
	await page.getByRole("tab", { name: "Workflow and charter" }).click();
	await page.getByRole("button", { name: "Edit workflow" }).click();
	const dialog = page.getByRole("dialog");
	await dialog.getByRole("button", { name: "Edit A" }).click();
	await dialog.getByLabel("Where A goes on to").selectOption("ways");
	await dialog.getByLabel("Way 1 of A", { exact: true }).selectOption({ label: "C" });
	await dialog.getByRole("button", { name: "Edit B" }).click();
	await expect(dialog.getByRole("status")).toContainText("Nothing passes to this stage");
	await expect(dialog.getByRole("button", { name: "Save", exact: true })).toBeDisabled();
});
