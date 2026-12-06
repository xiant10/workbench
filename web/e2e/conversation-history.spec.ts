import { expect, type Page, test } from "@playwright/test";

// The history's titles and empty conversations (fix-conversation-history), against the e2e stack's agent-pi.

const PORT = process.env.E2E_PORT ?? "8083";
const PASSWORD = "t10-sample-password";
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");

async function signIn(page: Page): Promise<void> {
	await page.goto("/");
	await page.locator("#name").fill("sample-member");
	await page.locator("#password").fill(PASSWORD);
	await page.locator("#password").press("Enter");
	await page.waitForURL(new RegExp(`127\\.0\\.0\\.1:${PORT}/t/`));
}

/** One call to the agent as the signed-in person, as another client would make it. */
function call(page: Page, method: string, params: Record<string, unknown> = {}, session?: string) {
	return page.evaluate(
		async ([method, params, session]) => {
			const headers: Record<string, string> = { "content-type": "application/json", "agent-method": method as string };
			if (session) headers["agent-session-id"] = session as string;
			const res = await fetch("/api/agents/assistant/agent", { method: "POST", headers, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) });
			return (await res.json()).result;
		},
		[method, params, session] as const,
	);
}

test("titles and empty conversations in the history", async ({ page }) => {
	await signIn(page);
	const tenant = /\/t\/([^/]+)/.exec(page.url())?.[1] as string;
	const run = Date.now();

	// Another client's conversations: one nobody sent anything to, made an hour "ago", and one with a message.
	const empty = (await call(page, "session.create")).sessionId as string;
	const used = (await call(page, "session.create")).sessionId as string;
	await call(page, "session.prompt", { input: `Elsewhere ${run}\nmore lines`, wait: true }, used);
	// The agent named it from the first line, and the history shows that.
	await page.route("**/api/agents/assistant/agent", async (route) => {
		if (route.request().headers()["agent-method"] !== "session.list") return route.continue();
		const response = await route.fetch();
		const body = await response.json();
		for (const session of body.result?.sessions ?? []) if (session.sessionId === empty) session.createdAt = Date.now() - 60 * 60 * 1000;
		await route.fulfill({ response, json: body });
	});
	await page.reload();
	const history = page.locator(".session");
	await expect(history.getByRole("link", { name: `Elsewhere ${run}` })).toBeVisible();
	await expect(page.locator(`.session a[href$="/c/${empty}"]`)).toHaveCount(0);

	// Opened by its link, the empty one says so, is listed while open, and can be deleted.
	await page.goto(`/t/${tenant}/c/${empty}`);
	await expect(page.getByRole("status").filter({ hasText: /Nothing has been said here yet|这里还没有任何内容/ })).toBeVisible();
	await expect(page.locator(`.session a[href$="/c/${empty}"]`)).toHaveCount(1);
	await page.getByRole("button", { name: /Delete this conversation|删除此对话/ }).click();
	await page.getByRole("dialog").getByRole("button", { name: /^(Delete|删除)$/ }).click();
	await page.waitForURL(new RegExp(`/t/${tenant}/?$`));
	await expect.poll(async () => ((await call(page, "session.list")).sessions as { sessionId: string }[]).some((s) => s.sessionId === empty)).toBe(false);

	// An untitled conversation with messages, as older ones are, is named when it's opened.
	const old = (await call(page, "session.create")).sessionId as string;
	await call(page, "session.prompt", { input: `Older ${run}`, wait: true }, old);
	await call(page, "session.update", { title: " " }, old);
	await page.goto(`/t/${tenant}/c/${old}`);
	await expect(page.locator(".conversation-head h1")).toHaveText(`Older ${run}`);
	await expect(history.getByRole("link", { name: `Older ${run}` })).toBeVisible();

	// A conversation started with only a picture is titled Picture, not a blank row.
	await page.goto(`/t/${tenant}/`);
	await page.locator(".composer input[type=file]").setInputFiles({ name: "dot.png", mimeType: "image/png", buffer: PNG });
	await page.locator(".composer textarea").press("Enter");
	await page.waitForURL(/\/c\//);
	await expect(page.locator(".conversation-head h1")).toHaveText(/^(Picture|图片)$/);
	await expect(history.filter({ has: page.locator(`a[href$="${new URL(page.url()).pathname.split("/c/")[1]}"]`) })).toContainText(/Picture|图片/);
});
