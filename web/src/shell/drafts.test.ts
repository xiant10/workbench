import { describe, expect, it } from "vitest";
import { OntologyClient, workbenchModules } from "../kit/ontology.ts";
import { confirmDraft, loadDrafts, personID } from "./drafts.ts";

const descriptor = (module: string) => ({ module, version: 1, object_types: {}, action_types: {}, restricted: [], interfaces: [], events: {}, tenant: { revision: 1 } });

/** Recorded answers from two modules with drafts, and one that's down. */
function modules(confirmAnswers: Record<string, unknown>[] = []) {
	const calls: string[] = [];
	const answers: Record<string, unknown> = {
		"GET /api/modules/collab/v1/module": { id: "collab", api_version: 1, features: ["attention", "ontology"] },
		"GET /api/modules/collab/v1/ontology": descriptor("collab"),
		"GET /api/modules/collab/v1/proposals": {
			proposals: [
				{ id: "prp_1", action: "work_item.send", object: "collab:work_item:wi_1", revision: 2, params: { to: "auth:user:usr_bob" }, agent: "agent-ti", created_at: "2026-11-27T09:00:00Z", expires_at: "2026-12-04T09:00:00Z" },
				{ id: "prp_2", action: "work_item.comment", object: "collab:work_item:wi_2", revision: 1, params: { body: "Done" }, agent: "agent-ti", created_at: "2026-11-27T08:00:00Z", expires_at: "2026-12-04T08:00:00Z" },
			],
		},
		"POST /api/modules/collab/v1/objects/resolve": { objects: [{ ref: "collab:work_item:wi_1", type: "work_item", title: "Quote for Contoso", actions: [] }] },
		"GET /api/modules/collab/v1/objects/work_item/wi_1": { ref: "collab:work_item:wi_1", type: "work_item", title: "Quote for Contoso", revision: 3, properties: {}, actions: [] },
		"GET /api/modules/property/v1/module": { id: "property", api_version: 1, features: ["ontology"] },
		"GET /api/modules/property/v1/ontology": descriptor("property"),
		"GET /api/modules/property/v1/proposals": {
			proposals: [{ id: "prp_9", action: "followup.create", params: { title: "Call back" }, agent: "agent-ti", created_at: "2026-11-27T10:00:00Z", expires_at: "2026-12-04T10:00:00Z" }],
		},
		"GET /api/modules/knowledge/v1/module": { id: "knowledge", api_version: 1, features: [] },
	};
	const fetch = async (input: string, init?: RequestInit) => {
		const key = `${init?.method ?? "GET"} ${input}`;
		calls.push(init?.body ? `${key} ${init.body}` : key);
		if (key.endsWith("/confirm")) {
			const next = confirmAnswers.shift() ?? {};
			const status = typeof next.status === "number" ? next.status : 200;
			return new Response(JSON.stringify(next.body ?? { object: null }), { status });
		}
		if (input.startsWith("/api/modules/automations")) return new Response("down", { status: 503 });
		const answer = answers[key];
		return answer === undefined ? new Response("{}", { status: 404 }) : new Response(JSON.stringify(answer), { status: 200 });
	};
	const client = new OntologyClient({ modules: workbenchModules(["automations", "collab", "knowledge", "property"]), fetch });
	return { client, calls };
}

describe("every module's drafts in one place", () => {
	it("lists them newest first, with their records, and names a module that didn't answer", async () => {
		const { client } = modules();
		const { drafts, failed } = await loadDrafts(client);
		expect(drafts.map((d) => d.proposal.id)).toEqual(["prp_9", "prp_1", "prp_2"]);
		expect(drafts.map((d) => d.module)).toEqual(["property", "collab", "collab"]);
		expect(drafts[1]?.resolved?.title).toBe("Quote for Contoso");
		// A record the person can't read now still shows as its reference.
		expect(drafts[2]?.resolved).toBeUndefined();
		expect(failed).toEqual(["automations"]);
	});

	it("narrows to the drafts about one record", async () => {
		const { client } = modules();
		const { drafts } = await loadDrafts(client, "collab:work_item:wi_1");
		expect(drafts.map((d) => d.proposal.id)).toEqual(["prp_1"]);
	});

	it("says when a record changed since its draft, and confirms it anyway with the current revision", async () => {
		const { client, calls } = modules([{ status: 409, body: { error: "stale_revision", message: "" } }, {}]);
		const draft = (await loadDrafts(client)).drafts[1];
		if (draft === undefined) throw new Error("no draft");
		const first = await confirmDraft(client, draft);
		expect(first).toEqual({ done: false, stale: true, revision: 3 });
		expect(await confirmDraft(client, draft, 3)).toEqual({ done: true });
		expect(calls.filter((call) => call.includes("/confirm"))).toEqual([
			"POST /api/modules/collab/v1/proposals/prp_1/confirm {}",
			'POST /api/modules/collab/v1/proposals/prp_1/confirm {"revision":3}',
		]);
	});

	it("passes on any other refusal", async () => {
		const { client } = modules([{ status: 403, body: { error: "forbidden", message: "" } }]);
		const draft = (await loadDrafts(client)).drafts[1];
		if (draft === undefined) throw new Error("no draft");
		await expect(confirmDraft(client, draft)).rejects.toMatchObject({ code: "forbidden" });
	});

	it("knows a person's reference", () => {
		expect(personID("auth:user:usr_bob")).toBe("usr_bob");
		expect(personID("collab:work_item:wi_1")).toBeUndefined();
		expect(personID(3)).toBeUndefined();
	});
});
