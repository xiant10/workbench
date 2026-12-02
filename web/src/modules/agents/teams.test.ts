import { describe, expect, it } from "vitest";
import { checkWorkflow } from "../collab/outputs.ts";
import { defaultAgent, isComplete, missingParts, needsRepository, plans, repoName, runnerScript, type TeamPlan, TEMPLATES, templateOf, workflowOf } from "./teams.ts";
import type { Teammate } from "./teammates.ts";

const holders = { builder: "acc_b", reviewer: "acc_r", tester: "acc_t" };

describe("work group templates", () => {
	it("each template's workflow passes the checks collab applies, in both languages", () => {
		// Blank has no workflow, so nothing is saved for it.
		for (const template of TEMPLATES.filter((each) => each.stages.length > 0)) {
			for (const language of ["en", "zh"] as const) {
				const workflow = workflowOf(template, language, holders, "usr_lead");
				expect(checkWorkflow(workflow.stages)).toEqual([]);
				for (const stage of workflow.stages) expect(stage.holders.every((holder) => holder !== "")).toBe(true);
			}
		}
	});

	it("Software delivery: Build owes a pull request link and tests, and the lead approves", () => {
		const workflow = workflowOf(templateOf("software"), "en", holders, "usr_lead");
		expect(workflow.stages.map((stage) => stage.name)).toEqual(["Build", "Review", "Test", "Approve"]);
		const build = workflow.stages[0]?.outputs;
		expect(build?.properties.pull_request?.type).toBe("link");
		expect(build?.required).toEqual(["pull_request", "tests"]);
		expect(workflow.stages[1]?.outputs?.order).toEqual(["findings"]);
		expect(workflow.stages[2]?.outputs?.required).toEqual(["tests", "summary"]);
		expect(workflow.stages[3]?.holders).toEqual(["usr_lead"]);
		expect(workflowOf(templateOf("software"), "zh", holders, "usr_lead").stages[0]?.name).toBe("开发");
	});

	it("role instructions say neither where the item goes nor to add links", () => {
		for (const role of templateOf("software").roles) {
			for (const text of [role.instructions.en, role.instructions.zh]) {
				expect(text).not.toContain("work_link");
				expect(text).not.toMatch(/send (it|the item) to|pass your stage/i);
			}
		}
		expect(templateOf("blank").stages).toEqual([]);
		expect(templateOf("blank").charter.en).toBe("");
	});
});

describe("a half-made work group", () => {
	const plan: TeamPlan = {
		ref: "team_1", template: "software", language: "en", name: "Payments", lead: "usr_lead", people: ["usr_p"], list: "lst_1",
		roles: templateOf("software").roles.map((role) => ({ key: role.key, name: role.name.en, agent: "coder", external: true, instructions: role.instructions.en })),
	};
	const teammate = (account: string, title: string): Teammate => ({ id: `tm_${account}`, account, agent: "coder", title, state: "active", bundle_major: 1, created_by: "usr_a", created_at: "", updated_at: "", version: 1 });
	const members = ["usr_a", "usr_lead", "usr_p", "acc_b", "acc_r", "acc_t"].map((user_id) => ({ user_id, role: "member" as const, source: "manual" as const }));

	it("lacks only what the list hasn't", () => {
		const teammates = [teammate("acc_b", "Builder"), teammate("acc_r", "Reviewer"), teammate("acc_t", "Tester")];
		const missing = missingParts(plan, { id: "lst_1", name: "Payments", members }, teammates);
		expect(missing).toEqual({ roles: [], workflow: true, charter: true, people: [] });
		expect(isComplete(missing)).toBe(false);
		// A teammate of that name off the list doesn't count.
		const off = missingParts(plan, { id: "lst_1", name: "Payments", members: members.filter((m) => m.user_id !== "acc_t"), workflow: {} as never, charter: { text: "x", by: "u", at: "" } }, teammates);
		expect(off.roles.map((role) => role.name)).toEqual(["Tester"]);
	});

	it("plans are kept per tenant, and a broken store reads as none", () => {
		const store = new Map<string, string>();
		const fake = { getItem: (key: string) => store.get(key) ?? null, setItem: (key: string, value: string) => void store.set(key, value) };
		expect(plans("ten_a", fake)).toEqual([]);
		store.set("wb:team-plans:ten_a", "not json");
		expect(plans("ten_a", fake)).toEqual([]);
	});
});

describe("teammates beside the code", () => {
	const choices = [
		{ name: "assistant", title: "Assistant" },
		{ name: "coder", title: "Coder", external: true },
	];
	it("a role that works in the repository starts on an agent beside the code, and is warned on one in t10", () => {
		const builder = templateOf("software").roles[0];
		expect(defaultAgent(choices, builder)).toBe("coder");
		expect(defaultAgent([choices[0]!], builder)).toBe("assistant");
		expect(needsRepository(builder, choices[0])).toBe(true);
		expect(needsRepository(builder, choices[1])).toBe(false);
	});

	it("the runner script gives each teammate its own clone", () => {
		expect(repoName("git@github.com:acme/Payments.git")).toBe("payments");
		expect(repoName("https://github.com/acme/web-app/")).toBe("web-app");
		const script = runnerScript("https://t10.test", "git@github.com:acme/payments.git", [
			{ name: "Builder", key: "k1" },
			{ name: "Test lead", key: "k2" },
		]);
		expect(script).toContain("export T10_URL=https://t10.test");
		expect(script).toContain('[ -d payments-builder ] || git clone "$REPO" payments-builder');
		expect(script).toContain("T10_RUNNER_KEY=k2 t10-runner -repo payments-test-lead &");
		expect(script.endsWith("wait")).toBe(true);
	});
});
