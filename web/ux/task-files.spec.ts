import { expect, type Page, test } from "@playwright/test";
import { mock } from "./fixtures.ts";

// A task's Files (workbench/task-files), against a fake collab. Felix, signed in, plays the spec's Alice (a collaborator)
// and Dan (an owner); the Builder is an agent teammate.

const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();
const can = { edit: true, cancel: false, claim: false, send: false, delete: false, manage_people: false };
const task = (rest: Record<string, unknown> = {}) => ({
	id: "wi1", title: "Fix the export", description: "", status: "doing", priority: "normal", due_at: null, creator_id: "usr_mei", version: 2,
	created_at: ago(600), updated_at: ago(60), can, pending_offers: [], working: [], links: [], questions: [], owners: ["usr_mei"], collaborators: ["u1", "acc_builder"], ...rest,
});
type File = { id: string; name: string; size: number; mime_type: string; sha256: string; added_by: string; added_by_name?: string; created_at: string };
const file = (id: string, name: string, size: number, by: string, minutes: number): File => ({ id, name, size, mime_type: "application/octet-stream", sha256: id, added_by: by, created_at: ago(minutes) });

/** A fake collab holding one task and its files, which records uploads and removals and adds their Activity. */
async function collab(page: Page, item: Record<string, unknown>, files: File[], answer?: { status: number; json: unknown }) {
	await mock(page);
	const posted: string[] = [];
	const removed: string[] = [];
	const events: Record<string, unknown>[] = [{ id: "e0", item_id: "wi1", actor_user_id: "usr_mei", kind: "item.created", at: ago(600), detail: {} }];
	await page.route("**/api/modules/collab/**", async (route) => {
		const request = route.request();
		const url = new URL(request.url());
		const path = url.pathname.replace("/api/modules/collab", "");
		if (path === "/work-items/wi1") return route.fulfill({ json: item });
		if (path === "/work-items/wi1/files" && request.method() === "GET") return route.fulfill({ json: { files } });
		if (path === "/work-items/wi1/files" && request.method() === "POST") {
			const name = url.searchParams.get("name") ?? "";
			posted.push(name);
			// Slow enough to see the progress.
			await new Promise((done) => setTimeout(done, 600));
			if (answer !== undefined) return route.fulfill({ status: answer.status, json: answer.json });
			const added = { ...file(`fil_${posted.length + 10}`, name, request.postDataBuffer()?.length ?? 0, "u1", 0), added_by_name: "Felix" };
			files.unshift(added);
			events.unshift({ id: `e${events.length}`, item_id: "wi1", actor_user_id: "u1", kind: "file.added", at: ago(0), detail: { file_id: added.id, name } });
			return route.fulfill({ status: 201, json: added });
		}
		const one = path.match(/^\/work-items\/wi1\/files\/([^/]+)$/)?.[1];
		if (one !== undefined && request.method() === "GET") {
			const found = files.find((each) => each.id === one);
			return route.fulfill({ status: 200, headers: { "content-type": "text/markdown", "content-disposition": `attachment; filename="${found?.name}"` }, body: "# Report\n" });
		}
		if (one !== undefined && request.method() === "DELETE") {
			removed.push(one);
			const at = files.findIndex((each) => each.id === one);
			const [gone] = files.splice(at, 1);
			events.unshift({ id: `e${events.length}`, item_id: "wi1", actor_user_id: "u1", kind: "file.removed", at: ago(0), detail: { file_id: one, name: gone?.name } });
			return route.fulfill({ status: 204, body: "" });
		}
		if (path === "/work-items/wi1/events") return route.fulfill({ json: { events, next_cursor: "" } });
		if (path === "/work-items/wi1/comments") return route.fulfill({ json: { comments: [], next_cursor: "" } });
		if (path === "/work-items/wi1/handoffs") return route.fulfill({ json: { handoffs: [] } });
		if (path === "/work-items/wi1/questions") return route.fulfill({ json: { questions: [] } });
		if (path === "/people/names") return route.fulfill({ json: { people: [] } });
		if (path === "/people")
			return route.fulfill({
				json: {
					people: [
						{ user_id: "u1", display_name: "Felix", org_unit_id: "" },
						{ user_id: "usr_mei", display_name: "Mei", org_unit_id: "" },
						{ user_id: "acc_builder", display_name: "Builder", org_unit_id: "", agent: true },
					],
				},
			});
		return route.fallback();
	});
	return { posted, removed };
}

const section = (page: Page) => page.getByTestId("task-files");

test("A report from the Builder: listed with its size, who and when, and clicking downloads it", async ({ page }) => {
	await collab(page, task(), [file("fil_1", "report.md", 4096, "acc_builder", 5)]);
	await page.goto("/t/demo/tasks/wi1");
	const files = section(page);
	await expect(files.getByRole("heading", { name: "Files" })).toBeVisible();
	const row = files.locator("li", { hasText: "report.md" });
	await expect(row).toContainText("report.md · 4 KB");
	await expect(row).toContainText("Builder");
	await expect(row).toContainText("5 minutes ago");
	// Felix neither added it nor owns the task.
	await expect(row.getByRole("button", { name: "Remove report.md" })).toHaveCount(0);
	// A download skips Playwright's routes, so this checks where it goes and under what name; collab sends the bytes.
	const download = page.waitForEvent("download");
	await row.getByRole("link", { name: /report\.md/ }).click();
	const saved = await download;
	expect(saved.suggestedFilename()).toBe("report.md");
	expect(saved.url()).toContain("/api/modules/collab/work-items/wi1/files/fil_1");
});

test("newest first, as collab lists them", async ({ page }) => {
	await collab(page, task(), [file("fil_2", "mock.png", 2048, "u1", 1), file("fil_1", "spec.pdf", 3 * 1024 * 1024, "acc_builder", 60)]);
	await page.goto("/t/demo/tasks/wi1");
	await expect(section(page).locator(".files-list li")).toHaveText([/mock\.png · 2 KB/, /spec\.pdf · 3 MB/]);
});

test("A screenshot dropped: it uploads with progress and joins the list", async ({ page }) => {
	const calls = await collab(page, task(), []);
	await page.goto("/t/demo/tasks/wi1");
	const files = section(page);
	await expect(files.getByRole("button", { name: "Add file" })).toBeVisible();
	const drop = await page.evaluateHandle(() => {
		const transfer = new DataTransfer();
		transfer.items.add(new File([new Uint8Array(20_000)], "error.png", { type: "image/png" }));
		return transfer;
	});
	await files.dispatchEvent("dragover", { dataTransfer: drop });
	await files.dispatchEvent("drop", { dataTransfer: drop });
	await expect(files.locator("progress")).toBeVisible();
	await expect(files.getByText("Adding error.png")).toBeVisible();
	await expect(files.locator(".files-list li", { hasText: "error.png" })).toContainText("Felix");
	await expect(files.locator("progress")).toHaveCount(0);
	expect(calls.posted).toEqual(["error.png"]);
	await expect(page.getByTestId("activity")).toContainText("Added file error.png");
});

test("a pasted file is added, and text pasted into a box isn't", async ({ page }) => {
	const calls = await collab(page, task(), []);
	await page.goto("/t/demo/tasks/wi1");
	await expect(section(page).getByRole("button", { name: "Add file" })).toBeVisible();
	await page.evaluate(() => {
		const transfer = new DataTransfer();
		transfer.items.add(new File(["shot"], "paste.png", { type: "image/png" }));
		document.body.dispatchEvent(new ClipboardEvent("paste", { clipboardData: transfer, bubbles: true }));
	});
	await expect(section(page).locator(".files-list li", { hasText: "paste.png" })).toBeVisible();
	expect(calls.posted).toEqual(["paste.png"]);

	// Into the title, a paste is the box's own.
	await page.getByRole("textbox", { name: "Title", exact: true }).evaluate((box) => {
		const transfer = new DataTransfer();
		transfer.items.add(new File(["shot"], "boxed.png", { type: "image/png" }));
		box.dispatchEvent(new ClipboardEvent("paste", { clipboardData: transfer, bubbles: true }));
	});
	await page.waitForTimeout(300);
	expect(calls.posted).toEqual(["paste.png"]);
});

test("Too large: a 6 MB file uploads nothing, and the page says it is over 5 MB", async ({ page }) => {
	const calls = await collab(page, task(), []);
	await page.goto("/t/demo/tasks/wi1");
	await section(page).locator('input[type="file"]').setInputFiles({ name: "dump.zip", mimeType: "application/zip", buffer: Buffer.alloc(6 * 1024 * 1024) });
	await expect(section(page).getByRole("alert")).toHaveText("dump.zip is over 5 MB, so it wasn't added.");
	expect(calls.posted).toEqual([]);
});

test("an eleventh file is refused before uploading", async ({ page }) => {
	const ten = Array.from({ length: 10 }, (_, n) => file(`fil_${n}`, `${n}.txt`, 10, "acc_builder", n + 1));
	const calls = await collab(page, task(), ten);
	await page.goto("/t/demo/tasks/wi1");
	await expect(section(page).locator(".files-list li")).toHaveCount(10);
	await section(page).locator('input[type="file"]').setInputFiles({ name: "more.txt", mimeType: "text/plain", buffer: Buffer.from("x") });
	await expect(section(page).getByRole("alert")).toHaveText("A task holds at most 10 files. Remove one to add more.txt.");
	expect(calls.posted).toEqual([]);
});

test("Her space is full: collab's 50 MB refusal says removing files or deleting old tasks frees space", async ({ page }) => {
	await collab(page, task(), [], { status: 413, json: { error: "account_file_limit", message: "your files have reached 50 MB" } });
	await page.goto("/t/demo/tasks/wi1");
	await section(page).locator('input[type="file"]').setInputFiles({ name: "log.txt", mimeType: "text/plain", buffer: Buffer.alloc(2 * 1024 * 1024) });
	await expect(section(page).getByRole("alert")).toHaveText("Your files have reached 50 MB, so log.txt wasn't added. Removing files or deleting old tasks frees space.");
	await expect(section(page).locator(".files-list li")).toHaveCount(0);
});

test("the tenant's limit is said as such", async ({ page }) => {
	await collab(page, task(), [], { status: 413, json: { error: "tenant_file_limit", message: "the tenant's files have reached 1 GB" } });
	await page.goto("/t/demo/tasks/wi1");
	await section(page).locator('input[type="file"]').setInputFiles({ name: "log.txt", mimeType: "text/plain", buffer: Buffer.from("x") });
	await expect(section(page).getByRole("alert")).toContainText("Your organization's files have reached their limit");
});

test("An owner removes: after confirming, it leaves the list and Activity says who removed it", async ({ page }) => {
	const calls = await collab(page, task({ owners: ["u1"], collaborators: ["acc_builder"] }), [file("fil_1", "notes.txt", 100, "acc_builder", 9), file("fil_2", "notes (2).txt", 100, "usr_mei", 3)]);
	await page.goto("/t/demo/tasks/wi1");
	const files = section(page);
	await files.getByRole("button", { name: "Remove notes (2).txt" }).click();
	const dialog = page.getByRole("dialog");
	await expect(dialog).toContainText("Remove notes (2).txt?");
	await dialog.getByRole("button", { name: "Remove", exact: true }).click();
	await expect(files.locator(".files-list li", { hasText: "notes (2).txt" })).toHaveCount(0);
	await expect(files.locator(".files-list li", { hasText: "notes.txt" })).toBeVisible();
	expect(calls.removed).toEqual(["fil_2"]);
	const line = page.getByTestId("activity").locator(".timeline-entry", { hasText: "Removed file notes (2).txt" });
	await expect(line).toContainText("Felix");
});

test("cancelling the confirm keeps the file", async ({ page }) => {
	const calls = await collab(page, task({ owners: ["u1"] }), [file("fil_1", "notes.txt", 100, "acc_builder", 9)]);
	await page.goto("/t/demo/tasks/wi1");
	await section(page).getByRole("button", { name: "Remove notes.txt" }).click();
	await page.getByRole("dialog").getByRole("button", { name: "Cancel" }).click();
	await expect(section(page).locator(".files-list li", { hasText: "notes.txt" })).toBeVisible();
	expect(calls.removed).toEqual([]);
});

test("the adder sees Remove on their own file only", async ({ page }) => {
	await collab(page, task(), [file("fil_1", "mine.txt", 10, "u1", 2), file("fil_2", "theirs.txt", 10, "acc_builder", 3)]);
	await page.goto("/t/demo/tasks/wi1");
	await expect(section(page).getByRole("button", { name: "Remove mine.txt" })).toBeVisible();
	await expect(section(page).getByRole("button", { name: "Remove theirs.txt" })).toHaveCount(0);
});

test("someone who may only read sees the files with no add or remove, and no section when there are none", async ({ page }) => {
	const files = [file("fil_1", "report.md", 4096, "acc_builder", 5)];
	await collab(page, task({ can: { ...can, edit: false }, collaborators: [] }), files);
	await page.goto("/t/demo/tasks/wi1");
	await expect(section(page).locator(".files-list li")).toHaveCount(1);
	await expect(section(page).getByRole("button", { name: "Add file" })).toHaveCount(0);
	await expect(section(page).getByRole("button", { name: /Remove/ })).toHaveCount(0);

	files.splice(0, 1);
	await page.reload();
	await expect(page.getByRole("textbox", { name: "Title", exact: true })).toBeVisible();
	await expect(section(page)).toHaveCount(0);
});
