import { expect, type Page, test } from "@playwright/test";
import { mock } from "./fixtures.ts";

// A work group task's Activity, against a fake collab shaped like the sdlc sample team: Builder asked Mei a question and
// passed Build with a report, Reviewer and Tester passed theirs, and Felix, the lead reading it, holds Approve. Builder and
// Reviewer have since been retired, so the people search doesn't list them; collab's names route still names them.

const at = (minute: number) => new Date(Date.UTC(2026, 11, 2, 15, minute)).toISOString();
const stages = [
	{ id: "build", name: "Build", holders: ["acc_builder"], holder: "acc_builder" },
	{ id: "review", name: "Review", holders: ["acc_reviewer"], holder: "acc_reviewer" },
	{ id: "test", name: "Test", holders: ["acc_tester"], holder: "acc_tester" },
	{ id: "approve", name: "Approve", holders: ["u1"], holder: "u1" },
];
const workflow = { work_group_id: "wg1", version: 1, stages, rounds: 3, lead: "u1", auto_start: true, updated_by: "u1", updated_at: at(0) };
const base = {
	description: "sum() gives the wrong total.", status: "doing", priority: "normal", due_at: null, creator_id: "u1", work_group_id: "wg1", version: 9,
	created_at: at(0), updated_at: at(20), can: { edit: true, cancel: true, claim: false, send: true, delete: true, manage_people: true },
	pending_offers: [], working: [], links: [],
};
const onFlow = { ...base, id: "wi1", title: "Fix sum()", owners: ["u1"], collaborators: ["acc_builder", "acc_reviewer", "acc_tester"], stage: "approve", workflow: { workflow, stage: stages[3], pass: { done: true }, rounds: 0 }, questions: [] };
const offFlow = { ...base, id: "wi2", title: "Record the CI convention", owners: ["acc_tester"], collaborators: ["u1"], workflow: { workflow, stage: null, rounds: 0 }, questions: [] };

const ev = (id: string, actor: string, kind: string, minute: number, detail: Record<string, unknown> = {}) => ({ id, item_id: "wi1", actor_user_id: actor, kind, at: at(minute), detail });
const events = [
	ev("e1", "u1", "item.created", 0),
	ev("e2", "u1", "workflow.moved", 0, { reason: "auto_start", to_stage: "build", to: "acc_builder" }),
	ev("e3", "acc_builder", "question.asked", 1, { question_id: "q1", asker: "acc_builder", to: "usr_mei" }),
	ev("e4", "usr_mei", "question.answered", 2, { question_id: "q1", asker: "acc_builder", to: "usr_mei" }),
	ev("e5", "acc_builder", "comment.added", 5),
	ev("e6", "acc_builder", "link.added", 5),
	ev("e7", "acc_builder", "workflow.moved", 5, { from_stage: "build", to_stage: "review", to: "acc_reviewer", result: "pass", handoff_id: "h1" }),
	ev("e8", "acc_reviewer", "workflow.moved", 10, { from_stage: "review", to_stage: "test", to: "acc_tester", result: "pass", handoff_id: "h2" }),
	ev("e9", "acc_tester", "workflow.moved", 15, { from_stage: "test", to_stage: "approve", to: "u1", result: "pass", handoff_id: "h3" }),
];
const comments = [{ id: "c1", author_id: "acc_builder", body: "Fixed sum() in commit 6edb999. As the lead answered, values that aren't numbers are skipped.", created_at: at(5) }];
const handoffs = [
	{ id: "h1", from_stage: "build", to_stage: "review", result: "pass", round: 0, by: "acc_builder", to: "acc_reviewer", note: "Fixed the off-by-one.", output: {}, at: at(5) },
	{ id: "h2", from_stage: "review", to_stage: "test", result: "pass", round: 0, by: "acc_reviewer", to: "acc_tester", note: "Looks right.", output: {}, at: at(10) },
	{ id: "h3", from_stage: "test", to_stage: "approve", result: "pass", round: 0, by: "acc_tester", to: "u1", note: "Tests pass.", output: {}, at: at(15) },
];
const questions = [
	{ id: "q1", item_id: "wi1", asker: "acc_builder", to: "usr_mei", first_to: "usr_mei", question: "Should sum() skip values that aren't numbers?", answer: "Yes: skip anything that isn't a number.", answered_by: "usr_mei", state: "answered", asked_at: at(1), answered_at: at(2) },
];

/** A list as collab returns it for this request: reversed when asked newest first. */
function newestFirst<T>(url: URL, list: T[]): T[] {
	return url.searchParams.get("order") === "desc" ? [...list].reverse() : list;
}

async function collab(page: Page) {
	await mock(page);
	const asked: string[] = [];
	await page.route("**/api/modules/collab/**", (route) => {
		const url = new URL(route.request().url());
		const path = url.pathname.replace("/api/modules/collab", "");
		if (path === "/work-items/wi1") return route.fulfill({ json: onFlow });
		if (path === "/work-items/wi2") return route.fulfill({ json: offFlow });
		// Workbench reads a task's comments and events newest first.
		if (path === "/work-items/wi1/events") return route.fulfill({ json: { events: newestFirst(url, events), next_cursor: "" } });
		if (path === "/work-items/wi1/comments") return route.fulfill({ json: { comments: newestFirst(url, comments), next_cursor: "" } });
		if (path === "/work-items/wi1/handoffs") return route.fulfill({ json: { handoffs } });
		if (path === "/work-items/wi1/questions") return route.fulfill({ json: { questions } });
		if (path.match(/^\/work-items\/wi2\/(events|comments)$/)) return route.fulfill({ json: { events: [], comments: [], next_cursor: "" } });
		if (path.match(/^\/work-items\/wi2\/(handoffs|questions)$/)) return route.fulfill({ json: { handoffs: [], questions: [] } });
		if (path === "/work-groups/wg1") return route.fulfill({ json: { id: "wg1", name: "Payments", members: [] } });
		if (path === "/people/names") {
			const ids = (url.searchParams.get("ids") ?? "").split(",");
			asked.push(...ids);
			const known = [
				{ user_id: "acc_builder", display_name: "Builder", agent: true, former: true },
				{ user_id: "acc_reviewer", display_name: "Reviewer", agent: true, former: true },
			];
			return route.fulfill({ json: { people: known.filter((person) => ids.includes(person.user_id)) } });
		}
		if (path === "/people")
			return route.fulfill({
				json: {
					people: [
						{ user_id: "u1", display_name: "Felix", org_unit_id: "" },
						{ user_id: "usr_mei", display_name: "Mei", org_unit_id: "" },
						{ user_id: "acc_tester", display_name: "Tester", org_unit_id: "", agent: true },
					],
				},
			});
		return route.fallback();
	});
	return asked;
}

test("a work group task tells who did what, and keeps the answered question", async ({ page }) => {
	const asked = await collab(page);
	await page.setViewportSize({ width: 1440, height: 1600 });
	await page.goto("/t/demo/tasks/wi1");
	const activity = page.getByTestId("activity");

	// Newest first: Tester's pass to Approve leads, the task's creation ends it, and the comment box is above them all.
	await expect(activity.locator(".timeline-entry").first()).toContainText("Test → Approve");
	await expect(activity.locator(".timeline-entry").last()).toContainText("Created");
	const box = await page.locator(".task-activity .comment-box").boundingBox();
	const first = await activity.locator(".timeline-entry").first().boundingBox();
	expect(box !== null && first !== null && box.y < first.y).toBe(true);

	// The answered question stays, with who asked whom and the answer, and never says "you" to a lead who wasn't asked.
	const question = activity.locator('[data-kind="question"]');
	await expect(question).toContainText("Builder (former)");
	await expect(question).toContainText("Asked Mei a question");
	await expect(question).toContainText("Should sum() skip values that aren't numbers?");
	await expect(question).toContainText("Mei answered");
	await expect(question).toContainText("Yes: skip anything that isn't a number.");
	await expect(activity).not.toContainText("Asked you a question");

	// Builder's report sits in its hand-off, not on its own.
	const build = activity.locator('[data-kind="handoff"]').filter({ hasText: "Build → Review" });
	await expect(build).toContainText("Fixed the off-by-one.");
	await expect(build).toContainText("As the lead answered");
	await expect(activity.locator('[data-kind="comment"]')).toHaveCount(0);
	await expect(activity.locator('[data-kind="changes"]')).toContainText("Added a link");

	// Former members keep their names; nobody is unnamed.
	await expect(page.getByText("Reviewer (former)").first()).toBeVisible();
	await expect(page.locator("body")).not.toContainText("Unnamed member");
	expect(asked).not.toContain("u1");

	// The side panel says each person's part, and the diagram who did each stage.
	const side = page.locator(".task-side");
	await expect(side.getByRole("listitem").filter({ hasText: "Builder (former)" })).toContainText("Did Build");
	await expect(side.getByRole("listitem").filter({ hasText: "Tester" })).toContainText("Did Test");
	await expect(side.getByRole("listitem").filter({ hasText: "Felix" })).toContainText("Holds Approve");
	await expect(page.locator(".task-workflow .flow-node").filter({ hasText: "Review" }).locator(".flow-holders")).toContainText("Reviewer (former)");
});

test("a task off the workflow names no stage holders", async ({ page }) => {
	await collab(page);
	await page.goto("/t/demo/tasks/wi2");
	await expect(page.getByText("Not on this work group's workflow.")).toBeVisible();
	await expect(page.locator(".task-workflow .flow-node").first()).toBeVisible();
	await expect(page.locator(".task-workflow .flow-holders")).toHaveCount(0);
});

// A long task, two pages of each list, collab paging newest first; an agent writes Markdown, a person plain text.
const longItem = { ...base, id: "wi3", title: "A long task", owners: ["u1"], collaborators: ["acc_builder"], workflow: undefined, work_group_id: "wg1", questions: [] };
const longComments = [
	{ id: "lc1", author_id: "usr_mei", body: "line one\nline two - **not bold**", created_at: at(1) },
	{ id: "lc2", author_id: "acc_builder", body: "## Fixed\n- skip values that aren't numbers\n- `sum()` tested", created_at: at(3) },
	{ id: "lc3", author_id: "usr_mei", body: "Old enough to wait", created_at: at(5) },
	{ id: "lc4", author_id: "usr_mei", body: "Latest word", created_at: at(30) },
];
const longEvents = [
	{ ...ev("le1", "u1", "item.created", 0), item_id: "wi3" },
	{ ...ev("le2", "u1", "item.state_changed", 2, { from_state: "todo", to_state: "doing" }), item_id: "wi3" },
	{ ...ev("le3", "u1", "item.state_changed", 20, { from_state: "doing", to_state: "blocked" }), item_id: "wi3" },
	{ ...ev("le4", "u1", "item.state_changed", 25, { from_state: "blocked", to_state: "doing" }), item_id: "wi3" },
];

/** Pages of two, newest first, the cursor the index to start from. */
function pageOf<T>(url: URL, list: T[]): { items: T[]; next: string } {
	const newest = [...list].reverse();
	const from = Number(url.searchParams.get("cursor") || "0");
	const items = newest.slice(from, from + 2);
	return { items, next: from + 2 < newest.length ? String(from + 2) : "" };
}

async function longTask(page: Page) {
	await collab(page);
	const posted: string[] = [];
	await page.route((url) => url.pathname.startsWith("/api/modules/collab/work-items/wi3"), async (route) => {
		const url = new URL(route.request().url());
		const path = url.pathname.replace("/api/modules/collab", "");
		if (path === "/work-items/wi3") return route.fulfill({ json: longItem });
		if (path === "/work-items/wi3/comments" && route.request().method() === "POST") {
			const body = (route.request().postDataJSON() as { body: string }).body;
			posted.push(body);
			const comment = { id: `new${posted.length}`, author_id: "u1", body, created_at: new Date().toISOString() };
			longComments.push(comment);
			return route.fulfill({ status: 201, json: comment });
		}
		if (path === "/work-items/wi3/comments") {
			expect(url.searchParams.get("order")).toBe("desc");
			const { items, next } = pageOf(url, longComments);
			return route.fulfill({ json: { comments: items, next_cursor: next } });
		}
		if (path === "/work-items/wi3/events") {
			expect(url.searchParams.get("order")).toBe("desc");
			const { items, next } = pageOf(url, longEvents);
			return route.fulfill({ json: { events: items, next_cursor: next } });
		}
		if (path.match(/^\/work-items\/wi3\/(handoffs|questions)$/)) return route.fulfill({ json: { handoffs: [], questions: [] } });
		return route.fallback();
	});
	return posted;
}

test("a long task shows its newest activity first, and older activity on asking", async ({ page }) => {
	const posted = await longTask(page);
	await page.goto("/t/demo/tasks/wi3");
	const activity = page.getByTestId("activity");
	const entries = activity.locator(".timeline-entry");

	// The newest page of each: Mei's latest comment leads; nothing older than the oldest loaded shows yet.
	await expect(entries.first()).toContainText("Latest word");
	await expect(activity).not.toContainText("Old enough to wait");
	await expect(activity).not.toContainText("Created");
	const older = page.getByRole("button", { name: "Show older activity" });
	await expect(older).toBeVisible();

	// Older activity loads below, still newest first.
	await older.click();
	await expect(entries.last()).toContainText("Created");
	await expect(activity).toContainText("Old enough to wait");
	await expect(older).toHaveCount(0);
	const texts = await entries.allInnerTexts();
	const index = (text: string) => texts.findIndex((each) => each.includes(text));
	expect(index("Latest word")).toBeLessThan(index("Old enough to wait"));
	expect(index("Old enough to wait")).toBeLessThan(index("Fixed"));

	// An agent's Markdown renders; a person's text stays as typed, its line break kept.
	const agent = activity.locator('[data-kind="comment"]').filter({ hasText: "skip values" });
	await expect(agent.locator("h2")).toHaveText("Fixed");
	await expect(agent.locator("li")).toHaveCount(2);
	await expect(agent.locator("code")).toHaveText("sum()");
	await expect(agent).not.toContainText("##");
	const person = activity.locator('[data-kind="comment"]').filter({ hasText: "line one" });
	await expect(person.locator(".comment-text")).toHaveText("line one\nline two - **not bold**");
	await expect(person.locator("strong", { hasText: "not bold" })).toHaveCount(0);

	// A new comment from the box at the top shows first, right under it.
	await page.getByRole("textbox", { name: "Add a comment" }).fill("Picking this up");
	await page.getByRole("button", { name: "Send" }).click();
	await expect(entries.first()).toContainText("Picking this up");
	expect(posted).toEqual(["Picking this up"]);
});

test("the sweeper reads System, and recent entries say how long ago", async ({ page }) => {
	const recent = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();
	// collab's sweeper marks a stalled agent and removes a departed owner as system:sweep.
	const swept = [
		{ id: "s2", item_id: "wi1", actor_user_id: "system:sweep", kind: "owner.departed", at: recent(5), detail: {} },
		{ id: "s1", item_id: "wi1", actor_user_id: "system:sweep", kind: "work.agent_stalled", at: recent(120), detail: { state: "done" } },
	];
	events.push(...swept);
	try {
		await collab(page);
		await page.goto("/t/demo/tasks/wi1");
		const activity = page.getByTestId("activity");
		const first = activity.locator(".timeline-entry").first();
		await expect(first).toContainText("System");
		await expect(first.locator("time")).toHaveText("5 minutes ago");
		await expect(first.locator("time")).toHaveAttribute("title", /2026/);
		await expect(activity).not.toContainText("Unnamed member");
		// Entries older than a week show their date.
		await expect(activity.locator(".timeline-entry").last().locator("time")).toHaveText(/Dec 2, 2026/);
	} finally {
		events.splice(events.length - swept.length, swept.length);
	}
});
