import { expect, test, type Page } from "@playwright/test";

// Files in a conversation (the workspace's openspec chat-files and chat-images specs), against a stub harness and a
// stubbed t10-sandbox behind the module proxy: everything under /api is mocked, so this needs only the page.

const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";
const XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

type World = {
	capabilities: string[];
	metadata?: Record<string, unknown>;
	/** What the transcript holds. */
	messages?: unknown[];
	/** Uploads t10-sandbox took, by query. */
	uploads: string[];
	removed: string[];
	prompts: unknown[];
	/** Names t10-sandbox refuses at the person's limit. */
	full?: string[];
	/** Every agent call, in order, with its parameters. */
	calls?: { method: string; params: Record<string, unknown> }[];
	/** The answer to an upload waits for this. */
	slow?: Promise<void>;
};

async function open(page: Page, world: World, path = "/t/ten_a/c/ti.r0.1") {
	await page.addInitScript((frame) => {
		const original = window.fetch;
		window.fetch = (input, init) => {
			const accept = new Headers(init?.headers).get("accept") ?? "";
			if (String(input).endsWith("/agent") && accept.includes("text/event-stream")) {
				const body = new ReadableStream({ start: (controller) => controller.enqueue(new TextEncoder().encode(frame)) });
				return Promise.resolve(new Response(body, { status: 200, headers: { "content-type": "text/event-stream" } }));
			}
			return original(input, init);
		};
	}, `data: ${JSON.stringify({ params: { type: "snapshot", busy: false, inbox: [], tasks: [] } })}\n\n`);
	await page.route("**/auth/session", (route) => route.fulfill({ status: 200, contentType: "application/json", body: "{}" }));
	let next = 0;
	await page.route("**/api/**", async (route) => {
		const request = route.request();
		const url = new URL(request.url());
		const { pathname } = url;
		const method = request.method();
		const json = (body: unknown, status = 200) => route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
		if (pathname === "/api/me") return json({ user_id: "usr_alice", display_name: "Alice", sign_in_name: "alice", active_tenant: "ten_a", tenants: [{ id: "ten_a", name: "Acme", role: "member" }] });
		if (pathname === "/api/config") {
			return json({ agents: ["ti"], profiles: ["chat"], voice: false, account_url: "http://auth.test/v1/account", unavailable_modules: [], modules: [{ id: "sandbox", api_version: 1, features: [] }] });
		}
		if (pathname === "/api/preferences") return json({ language: "en", languages: ["en", "zh-Hans"] });
		if (pathname === "/api/modules/sandbox/me/workspaces/ti.r0.1/uploads" && method === "PUT") {
			const name = url.searchParams.get("name") ?? "";
			world.uploads.push(url.search);
			if (world.full?.includes(name)) return json({ error: "too_large", message: "your uploads have reached 50 MB; deleting old conversations frees space" }, 413);
			if (world.slow !== undefined) await world.slow;
			next += 1;
			const size = request.postDataBuffer()?.length ?? 0;
			const excerpt = name.endsWith(".pdf") ? { excerpt: "第一条 租期三年" } : {};
			return json({ id: `upl_${next}`, name, path: `uploads/${name}`, size, mimeType: request.headers()["content-type"] ?? "", staged: true, ...excerpt }, 201);
		}
		if (pathname.startsWith("/api/modules/sandbox/me/workspaces/ti.r0.1/uploads/") && method === "DELETE") {
			world.removed.push(pathname.split("/").pop() + url.search);
			return route.fulfill({ status: 204 });
		}
		if (pathname === "/api/modules/sandbox/me/workspaces/ti.r0.1/files") return json({ files: [] });
		if (pathname === "/api/modules/sandbox/me/workspaces/ti.r0.1/file") {
			return route.fulfill({ status: 200, contentType: "application/octet-stream", headers: { "content-disposition": 'attachment; filename="sales.xlsx"' }, body: "PK" });
		}
		if (pathname.endsWith("/notifications")) return json({ notifications: [], cursor: "" });
		if (pathname.startsWith("/api/modules/") || pathname.startsWith("/api/org/")) return json({ items: [] });
		if (method === "GET") return route.fulfill({ status: 200, contentType: "text/event-stream", body: `data: ${JSON.stringify({ params: { type: "snapshot", busy: false, inbox: [], tasks: [] } })}\n\n` });
		const agentMethod = request.headers()["agent-method"] ?? "";
		const session = { sessionId: "ti.r0.1", profile: "chat", createdAt: Date.now(), lastActiveAt: Date.now(), busy: false, capabilities: world.capabilities, metadata: world.metadata ?? { title: "Sales" } };
		world.calls?.push({ method: agentMethod, params: (request.postDataJSON() as { params: Record<string, unknown> }).params });
		if (agentMethod === "session.prompt") world.prompts.push((request.postDataJSON() as { params: { input: unknown } }).params.input);
		const result =
			agentMethod === "agents.list" ? { agents: [{ name: "ti", title: "Ti Assistant" }] }
			: agentMethod === "session.list" ? { sessions: [session] }
			: agentMethod === "session.get" || agentMethod === "session.create" || agentMethod === "session.update" ? session
			: agentMethod === "session.messages" ? { messages: world.messages ?? [] }
			: agentMethod === "session.prompt" ? { submissionId: 1, turnId: "t1", status: "accepted" }
			: {};
		return json({ jsonrpc: "2.0", id: 1, result });
	});
	await page.goto(path);
}

const world = (over: Partial<World> = {}): World => ({ capabilities: ["steer", "images", "files"], uploads: [], removed: [], prompts: [], ...over });
const bytes = (name: string, mimeType: string, size: number, fill = "x") => ({ name, mimeType, buffer: Buffer.alloc(size, fill) });
const png = (name: string) => ({ name, mimeType: "image/png", buffer: Buffer.from(PNG, "base64") });

test.describe("Attaching files", () => {
	test("a spreadsheet uploads as it's added, and the prompt names it", async ({ page }) => {
		const w = world();
		await open(page, w);
		await page.locator(".composer input[type=file]").setInputFiles([bytes("sales.xlsx", XLSX, 60 << 10, "\u0001")]);
		await expect(page.getByRole("button", { name: "Remove sales.xlsx" })).toBeVisible();
		await expect(page.locator(".file-attachments li").getByText("60 KB")).toBeVisible();
		expect(w.uploads).toEqual(["?name=sales.xlsx"]);
		await page.locator(".composer textarea").fill("汇总一下");
		await page.getByRole("button", { name: "Send" }).click();
		await expect.poll(() => w.prompts.length).toBe(1);
		expect(w.prompts[0]).toEqual([
			{ type: "text", text: "汇总一下" },
			{ type: "file", uploadId: "upl_1", name: "sales.xlsx", path: "uploads/sales.xlsx", mimeType: XLSX, size: 60 << 10 },
		]);
		await expect(page.locator(".file-attachments")).toHaveCount(0);
		expect(w.removed).toEqual([]);
	});

	test("a small text file goes whole, a document with its excerpt, and send waits for uploads", async ({ page }) => {
		let release = () => {};
		const w = world({ slow: new Promise<void>((resolve) => (release = resolve)) });
		await open(page, w);
		await page.locator(".composer input[type=file]").setInputFiles([bytes("q3.csv", "text/csv", 12 << 10, "a"), bytes("contract.pdf", "application/pdf", 9000, "\u0002")]);
		await page.locator(".composer textarea").fill("看看");
		await expect(page.getByText(/Uploading \d+%/).first()).toBeVisible();
		await expect(page.getByRole("button", { name: "Send" })).toBeDisabled();
		release();
		await expect(page.getByRole("button", { name: "Send" })).toBeEnabled();
		await page.getByRole("button", { name: "Send" }).click();
		await expect.poll(() => w.prompts.length).toBe(1);
		const parts = w.prompts[0] as { type: string; name?: string; text?: string; excerpt?: boolean }[];
		expect(parts.find((p) => p.name === "q3.csv")?.text).toBe("a".repeat(12 << 10));
		expect(parts.find((p) => p.name === "contract.pdf")).toMatchObject({ text: "第一条 租期三年", excerpt: true });
	});

	test("over 5 MB, an eleventh file, and the person's 50 MB are refused", async ({ page }) => {
		const w = world({ full: ["late.txt"] });
		await open(page, w);
		const input = page.locator(".composer input[type=file]");
		await input.setInputFiles([bytes("big.bin", "application/octet-stream", (6 << 20))]);
		await expect(page.getByText("big.bin is over the 5 MB limit.")).toBeVisible();
		expect(w.uploads).toEqual([]);
		await input.setInputFiles(Array.from({ length: 11 }, (_, n) => bytes(`f${n}.txt`, "text/plain", 3)));
		await expect(page.getByText("A message can carry at most 10 files. f10.txt wasn't added.")).toBeVisible();
		await expect(page.locator(".file-attachments li")).toHaveCount(10);
		await page.getByRole("button", { name: "Remove f0.txt" }).click();
		await input.setInputFiles([bytes("late.txt", "text/plain", 3)]);
		await expect(page.getByText("Your uploads have reached 50 MB. Deleting old conversations frees space.")).toBeVisible();
		await expect(page.locator(".file-attachments li")).toHaveCount(9);
	});

	test("removing a file before sending deletes its upload", async ({ page }) => {
		const w = world();
		await open(page, w);
		await page.locator(".composer input[type=file]").setInputFiles([bytes("draft.txt", "text/plain", 5, "d")]);
		await page.getByRole("button", { name: "Remove draft.txt" }).click();
		await expect.poll(() => w.removed).toEqual(["upl_1"]);
		await page.locator(".composer textarea").fill("nothing attached");
		await page.getByRole("button", { name: "Send" }).click();
		await expect.poll(() => w.prompts.length).toBe(1);
		expect(w.prompts[0]).toBe("nothing attached");
	});

	test("five photos: all five upload, the first four also go as pictures", async ({ page }) => {
		const w = world();
		await open(page, w);
		await page.locator(".composer input[type=file]").setInputFiles(["1", "2", "3", "4", "5"].map((n) => png(`${n}.png`)));
		await expect(page.locator(".file-attachments li")).toHaveCount(5);
		await expect(page.getByRole("button", { name: "Send" })).toBeEnabled();
		await page.getByRole("button", { name: "Send" }).click();
		await expect.poll(() => w.prompts.length).toBe(1);
		const parts = w.prompts[0] as { type: string }[];
		expect(parts.filter((p) => p.type === "image")).toHaveLength(4);
		expect(parts.filter((p) => p.type === "file")).toHaveLength(5);
	});

	test("a test chat's upload goes to its throwaway workspace", async ({ page }) => {
		const w = world({ metadata: { title: "Test", configDraft: true, simulate: true } });
		await open(page, w);
		await page.locator(".composer input[type=file]").setInputFiles([bytes("sample.csv", "text/csv", 8, "1")]);
		await expect.poll(() => w.uploads).toEqual(["?name=sample.csv&simulated=true"]);
	});

	test("a session without files takes pictures only, as before", async ({ page }) => {
		const w = world({ capabilities: ["steer", "images"] });
		await open(page, w);
		await expect(page.getByRole("button", { name: "Attach an image" })).toBeVisible();
		await expect(page.getByRole("button", { name: "Attach a file" })).toHaveCount(0);
		await page.locator(".composer input[type=file]").setInputFiles([bytes("contract.pdf", "application/pdf", 10)]);
		await expect(page.getByText("contract.pdf isn't an image. Paste document text into the message instead.")).toBeVisible();
		expect(w.uploads).toEqual([]);
	});
});

test("after reload, a sent file shows as a chip that downloads it", async ({ page }) => {
	const w = world({
		messages: [
			{ id: 1, role: "user", text: "汇总一下", files: [{ name: "sales.xlsx", path: "uploads/sales.xlsx", mimeType: XLSX, size: 2411520 }] },
			{ id: 2, role: "assistant", text: "好的。", stopReason: "stop" },
		],
	});
	await open(page, w);
	const chip = page.getByRole("link", { name: "sales.xlsx · 2.3 MB" });
	await expect(chip).toBeVisible();
	await expect(chip).toHaveAttribute("href", "/api/modules/sandbox/me/workspaces/ti.r0.1/file?path=uploads%2Fsales.xlsx");
	const download = page.waitForEvent("download");
	await chip.click();
	expect((await download).suggestedFilename()).toBe("sales.xlsx");
});

test.describe("On Home, before there's a conversation", () => {
	const made = (w: World) => (w.calls ?? []).filter((call) => ["session.create", "session.update", "session.prompt"].includes(call.method)).map((call) => call.method);

	test("a PDF opens a conversation, uploads into it, and the message goes there", async ({ page }) => {
		const w = world({ calls: [] });
		await open(page, w, "/t/ten_a");
		await expect(page.getByRole("button", { name: "Attach a file" })).toBeVisible();
		expect(made(w)).toEqual([]);
		await page.locator(".composer input[type=file]").setInputFiles([bytes("invoice.pdf", "application/pdf", 9000, "\u0002"), bytes("notes.md", "text/markdown", 4, "n")]);
		await expect(page.locator(".file-attachments li:not(.uploading)")).toHaveCount(2);
		await expect(page.locator(".home-agent select")).toBeDisabled();
		await page.locator(".composer textarea").fill("what is the amount?");
		await page.getByRole("button", { name: "Send" }).click();
		await page.waitForURL(/\/c\/ti\.r0\.1$/);
		expect(made(w)).toEqual(["session.create", "session.update", "session.prompt"]);
		expect(w.calls?.find((call) => call.method === "session.update")?.params).toEqual({ title: "what is the amount?" });
		expect(w.prompts[0]).toMatchObject([{ type: "text", text: "what is the amount?" }, { type: "file", path: "uploads/invoice.pdf", excerpt: true }, { type: "file", path: "uploads/notes.md", text: "nnnn" }]);
	});

	test("a message without files starts as before, after a file was removed too", async ({ page }) => {
		const w = world({ calls: [] });
		await open(page, w, "/t/ten_a");
		await page.locator(".composer input[type=file]").setInputFiles([bytes("draft.txt", "text/plain", 3)]);
		await page.getByRole("button", { name: "Remove draft.txt" }).click();
		await expect(page.locator(".home-agent select")).toBeEnabled();
		await page.locator(".composer textarea").fill("hi");
		await page.getByRole("button", { name: "Send" }).click();
		await expect.poll(() => w.prompts).toEqual(["hi"]);
	});

	for (const [what, capabilities] of [["without files", ["steer", "images"]], ["that lists no capabilities", undefined]] as const) {
		test(`an agent ${what} takes pictures, and refuses a PDF`, async ({ page }) => {
			const w = world({ capabilities: capabilities as unknown as string[] });
			await open(page, w, "/t/ten_a");
			const input = page.locator(".composer input[type=file]");
			await input.setInputFiles([bytes("contract.pdf", "application/pdf", 10)]);
			await expect(page.getByText("contract.pdf isn't an image. Paste document text into the message instead.")).toBeVisible();
			await input.setInputFiles([png("site.png")]);
			await expect(page.locator(".composer .attachments li")).toHaveCount(1);
			expect(w.uploads).toEqual([]);
		});
	}
});
