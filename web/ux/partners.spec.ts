import { expect, type Page, test } from "@playwright/test";
import { mock } from "./fixtures.ts";

// Partner sign-in on Administration, against a fake auth-server behind /api/org. See auth-server's
// docs/guides/partner-setup.md for what the real one answers.

const label = (en: string, zh: string) => ({ en, zh });

const ADAPTERS = [
	{
		kind: "oidc",
		labels: label("OpenID Connect", "OpenID Connect（OIDC）"),
		browser_proof: "start",
		default_claims: { subject: { path: "sub" }, email: { path: "email", lowercase: true } },
		settings: [
			{ name: "issuer", type: "url", required: true, secret: false, labels: label("Issuer URL", "签发方（Issuer）地址") },
			{ name: "client_id", type: "string", required: true, secret: false, labels: label("Client ID t10 was registered with", "客户端 ID") },
			{ name: "client_secret", type: "string", required: true, secret: true, labels: label("Client secret", "客户端密钥") },
			{ name: "scopes", type: "list", required: false, secret: false, default: "openid email profile", labels: label("Scopes, space separated", "授权范围") },
		],
	},
	{
		kind: "carrier-pigeon",
		labels: label("Carrier pigeon", "信鸽"),
		browser_proof: "post",
		default_claims: { subject: { path: "id" } },
		settings: [
			{ name: "loft", type: "string", required: true, secret: false, labels: label("Home loft", "鸽舍") },
			{ name: "ring", type: "string", required: false, secret: true, labels: label("Leg ring code", "脚环编码") },
		],
	},
];

type Fake = {
	partners: Record<string, unknown>[];
	links: { id: string; subject: string; user_id: string; created_at: string }[];
	/** Answer the next partner write with mfa_needed. */
	mfaNeeded: boolean;
	refuse?: { setting: string; why: string };
	check?: unknown;
	writes: { method: string; path: string; body: unknown }[];
};

async function fakeAuth(page: Page, options: { role?: "admin" | "member"; off?: boolean } = {}): Promise<Fake> {
	await mock(page);
	const fake: Fake = { partners: [], links: [], mfaNeeded: false, writes: [] };
	await page.route("**/api/me", (route) =>
		route.fulfill({ json: { user_id: "u1", display_name: "Felix", active_tenant: "demo", tenants: [{ id: "demo", name: "Demo", role: options.role ?? "admin" }] } }),
	);
	await page.route("**/api/org/demo/**", async (route) => {
		const request = route.request();
		const path = new URL(request.url()).pathname.replace("/api/org/demo/", "");
		const method = request.method();
		if (path === "members") return route.fulfill({ json: { members: [{ user_id: "usr_ada", name: "ada", display_name: "Ada", role: "member", status: "active", user_status: "active" }] } });
		if (path.startsWith("partner")) {
			if (options.off === true) return route.fulfill({ status: 404, json: { error: "not_found" } });
			if (path === "partner-adapters") return route.fulfill({ json: { adapters: ADAPTERS } });
			if (method !== "GET" && !path.endsWith("/check")) {
				if (fake.mfaNeeded) {
					fake.mfaNeeded = false;
					return route.fulfill({ status: 409, json: { error: "mfa_needed", error_description: "confirm with your second factor, then try again" } });
				}
				if (fake.refuse !== undefined) {
					const { setting, why } = fake.refuse;
					fake.refuse = undefined;
					return route.fulfill({ status: 400, json: { error: "invalid_request", error_description: why, setting } });
				}
				fake.writes.push({ method, path, body: request.postDataJSON() });
			}
			if (path === "partners" && method === "GET") return route.fulfill({ json: { partners: fake.partners } });
			if (path === "partners" && method === "POST") {
				const body = request.postDataJSON();
				const id = `prt_${fake.partners.length + 1}`;
				const secrets = Object.fromEntries(Object.keys(body.secrets ?? {}).map((name) => [name, { set: true, set_at: "2026-12-04T09:30:00Z" }]));
				const partner = {
					id, ...body, secrets, status: "active", created_at: "2026-12-04T09:30:00Z",
					launch_url: `https://auth.example/v1/partners/${id}/launch`, callback_url: `https://auth.example/v1/partners/${id}/callback`,
				};
				fake.partners.push(partner);
				return route.fulfill({ status: 201, json: partner });
			}
			const one = /^partners\/([^/]+)(\/.*)?$/.exec(path);
			const partner = fake.partners.find((item) => item.id === one?.[1]);
			if (partner === undefined) return route.fulfill({ status: 404, json: { error: "not_found" } });
			if (one?.[2] === "/check") return route.fulfill({ json: fake.check ?? { ok: true, found: { issuer: partner.settings, key_ids: ["k1"] } } });
			if (one?.[2] === "/links" && method === "GET") return route.fulfill({ json: { links: fake.links } });
			if (one?.[2] === "/links" && method === "POST") {
				const body = request.postDataJSON();
				const link = { id: `pln_${fake.links.length + 1}`, subject: body.subject, user_id: body.user_id, created_at: "2026-12-04T09:31:00Z" };
				fake.links.push(link);
				return route.fulfill({ status: 201, json: link });
			}
			if (one?.[2]?.startsWith("/links/") && method === "DELETE") {
				const subject = decodeURIComponent(one[2].slice("/links/".length));
				fake.links = fake.links.filter((link) => link.subject !== subject);
				return route.fulfill({ status: 204 });
			}
			if (method === "PATCH") {
				Object.assign(partner, request.postDataJSON());
				return route.fulfill({ json: partner });
			}
		}
		return route.fulfill({ json: {} });
	});
	return fake;
}

const oidcPartner = {
	id: "prt_9",
	name: "Portal",
	adapter: "oidc",
	settings: { issuer: "https://id.partner.example", client_id: "t10", scopes: "" },
	secrets: { client_secret: { set: true, set_at: "2026-11-30T08:00:00Z" } },
	claim_map: {},
	new_users: "linked_only",
	allow: {},
	vouches_mfa: false,
	status: "active",
	created_at: "2026-11-30T08:00:00Z",
	launch_url: "https://auth.example/v1/partners/prt_9/launch",
	callback_url: "https://auth.example/v1/partners/prt_9/callback",
};

test("a member doesn't see Partner sign-in", async ({ page }) => {
	await fakeAuth(page, { role: "member" });
	await page.goto("/t/demo/admin");
	await expect(page.getByRole("tab", { name: "Partner sign-in" })).toHaveCount(0);
});

test("with partner sign-in off, the tab isn't shown", async ({ page }) => {
	await fakeAuth(page, { off: true });
	await page.goto("/t/demo/admin");
	await expect(page.getByRole("tab", { name: "People" })).toBeVisible();
	await expect(page.getByRole("tab", { name: "Partner sign-in" })).toHaveCount(0);
});

test("an admin adds an OIDC partner, drawn from the adapter's settings", async ({ page }) => {
	const fake = await fakeAuth(page);
	await page.goto("/t/demo/admin?tab=partners");
	await page.getByRole("button", { name: "Add a partner" }).click();
	const form = page.getByRole("dialog", { name: "Add a partner" });
	for (const field of ["Issuer URL", "Client ID t10 was registered with", "Client secret", "Scopes, space separated"]) await expect(form.getByLabel(field)).toBeVisible();

	// An adapter Workbench has never seen draws its own two fields.
	await form.getByLabel("Connection type").selectOption({ label: "Carrier pigeon" });
	await expect(form.getByLabel("Home loft")).toBeVisible();
	await expect(form.getByLabel("Leg ring code")).toBeVisible();
	await expect(form.getByLabel("Issuer URL")).toHaveCount(0);
	await form.getByLabel("Connection type").selectOption({ label: "OpenID Connect" });

	await form.getByLabel("Name", { exact: true }).fill("Portal");
	await form.getByLabel("Issuer URL").fill("https://id.partner.example");
	await form.getByLabel("Client ID t10 was registered with").fill("t10");
	await form.getByLabel("Client secret").fill("s3cret");
	await form.getByLabel("Create an account on first sign-in").check();
	await form.getByLabel("Allowed email domains").fill("partner.example");
	await form.getByText("Advanced").click();
	await expect(form.getByLabel("Subject claim")).toHaveValue("sub");
	await form.getByRole("button", { name: "Save" }).click();
	await expect(form).toHaveCount(0);

	const row = page.locator(".partner-row").filter({ hasText: "Portal" });
	await expect(row).toContainText("Enabled");
	await expect(row).toContainText("https://auth.example/v1/partners/prt_1/launch");
	await expect(row).toContainText("https://auth.example/v1/partners/prt_1/callback");
	await expect(row.getByRole("button", { name: "Copy launch URL" })).toBeVisible();
	expect(fake.writes[0]?.body).toMatchObject({
		name: "Portal", adapter: "oidc", settings: { issuer: "https://id.partner.example", client_id: "t10" }, secrets: { client_secret: "s3cret" },
		new_users: "create", allow: { email_domains: ["partner.example"] },
	});
});

test("a refused setting shows beside its field and keeps what was typed", async ({ page }) => {
	const fake = await fakeAuth(page);
	fake.refuse = { setting: "settings.issuer", why: "must be https" };
	await page.goto("/t/demo/admin?tab=partners");
	await page.getByRole("button", { name: "Add a partner" }).click();
	const form = page.getByRole("dialog", { name: "Add a partner" });
	await form.getByLabel("Name", { exact: true }).fill("Portal");
	await form.getByLabel("Issuer URL").fill("http://id.partner.example");
	await form.getByLabel("Client ID t10 was registered with").fill("t10");
	await form.getByRole("button", { name: "Save" }).click();
	const issuer = form.locator("label").filter({ hasText: "Issuer URL" });
	await expect(issuer.getByRole("alert")).toHaveText("must be https");
	await expect(form.getByLabel("Issuer URL")).toHaveValue("http://id.partner.example");
});

test("a set secret shows when it was set, never its value", async ({ page }) => {
	const fake = await fakeAuth(page);
	fake.partners.push({ ...oidcPartner });
	await page.goto("/t/demo/admin?tab=partners");
	await page.locator(".partner-row").filter({ hasText: "Portal" }).getByRole("button", { name: "Edit" }).click();
	const form = page.getByRole("dialog", { name: "Edit partner" });
	const secret = form.locator("label").filter({ hasText: "Client secret" });
	await expect(secret).toContainText("Set ·");
	await expect(form.getByLabel("Client secret")).toHaveValue("");
	// Saving without typing one leaves it as it is.
	await form.getByRole("button", { name: "Save" }).click();
	await expect(form).toHaveCount(0);
	expect(fake.writes[0]?.body).toMatchObject({ secrets: {} });
});

test("a check names the setting it found wrong", async ({ page }) => {
	const fake = await fakeAuth(page);
	fake.partners.push({ ...oidcPartner });
	fake.check = { ok: false, setting: "settings.issuer", problem: "the provider names another issuer" };
	await page.goto("/t/demo/admin?tab=partners");
	const row = page.locator(".partner-row").filter({ hasText: "Portal" });
	await row.getByRole("button", { name: "Check configuration" }).click();
	await expect(row.getByRole("alert")).toHaveText("Issuer URL: the provider names another issuer");
	await page.screenshot({ path: "test-results/partners.png", fullPage: true });
	await row.getByRole("button", { name: "Edit" }).click();
	await page.screenshot({ path: "test-results/partner-form.png", fullPage: true });
});

test("a save that needs a fresh second factor signs in again, then is sent", async ({ page }) => {
	const fake = await fakeAuth(page);
	fake.mfaNeeded = true;
	let stepUp = "";
	await page.route("**/auth/login?**", (route) => {
		stepUp = route.request().url();
		// The auth service would ask for the code and send the browser back to next.
		return route.fulfill({ status: 302, headers: { location: new URL(route.request().url()).searchParams.get("next") ?? "/" } });
	});
	await page.goto("/t/demo/admin?tab=partners");
	await page.getByRole("button", { name: "Add a partner" }).click();
	const form = page.getByRole("dialog", { name: "Add a partner" });
	await form.getByLabel("Name", { exact: true }).fill("Portal");
	await form.getByLabel("Issuer URL").fill("https://id.partner.example");
	await form.getByLabel("Client ID t10 was registered with").fill("t10");
	await form.getByRole("button", { name: "Save" }).click();
	await page.getByRole("dialog", { name: "Confirm it's you" }).getByRole("button", { name: "Continue" }).click();
	await expect(page.locator(".partner-row").filter({ hasText: "Portal" })).toContainText("Enabled");
	expect(stepUp).toContain("stepup=1");
	expect(fake.writes).toHaveLength(1);
	expect(fake.partners).toHaveLength(1);
});

test("an admin links a member to a subject and removes the link", async ({ page }) => {
	const fake = await fakeAuth(page);
	fake.partners.push({ ...oidcPartner });
	await page.goto("/t/demo/admin?tab=partners");
	await page.locator(".partner-row").filter({ hasText: "Portal" }).getByRole("button", { name: "Linked accounts" }).click();
	const links = page.getByRole("dialog", { name: "Linked accounts for Portal" });
	await links.getByLabel("Member").selectOption({ label: "Ada" });
	await links.getByLabel("Partner account").fill("k-1001");
	await links.getByRole("button", { name: "Link account" }).click();
	await expect(links.locator(".row").filter({ hasText: "k-1001 → Ada" })).toBeVisible();

	await links.getByRole("button", { name: "Remove k-1001" }).click();
	const confirm = page.getByRole("dialog", { name: "Remove link?" });
	await expect(confirm).toContainText("After removal, this member's sign-ins through this partner stop working.");
	await confirm.getByRole("button", { name: "Remove", exact: true }).click();
	await expect(links.locator(".row").filter({ hasText: "k-1001" })).toHaveCount(0);
	expect(fake.links).toEqual([]);
});
