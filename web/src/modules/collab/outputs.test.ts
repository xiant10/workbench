import { describe, expect, it } from "vitest";
import { checkWorkflow, draftOutputs, formOutput, keyOf, shownValue, toStageOutputs } from "./outputs.ts";

describe("stage outputs in the editor", () => {
	it("keys come from titles and never repeat", () => {
		expect(keyOf("Pull request", [])).toBe("pull_request");
		expect(keyOf("Test result", ["test_result"])).toBe("test_result_2");
		expect(keyOf("测试结果", [])).toBe("field");
		expect(keyOf("2 reviewers", [])).toBe("reviewers");
	});

	it("round-trip what the editor saves", () => {
		const outputs = toStageOutputs([
			{ key: "pull_request", title: "Pull request", kind: "link", options: "", required: true },
			{ key: "tests", title: "Tests", kind: "choice", options: "passed, failed", required: true },
			{ key: "notes", title: "Notes", kind: "string", options: "", required: false },
			{ key: "empty", title: " ", kind: "string", options: "", required: true },
		]);
		expect(outputs).toEqual({
			type: "object",
			properties: {
				pull_request: { type: "link", title: "Pull request" },
				tests: { type: "string", title: "Tests", enum: ["passed", "failed"] },
				notes: { type: "string", title: "Notes" },
			},
			order: ["pull_request", "tests", "notes"],
			required: ["pull_request", "tests"],
		});
		expect(draftOutputs(outputs).map((draft) => [draft.key, draft.kind, draft.required])).toEqual([
			["pull_request", "link", true],
			["tests", "choice", true],
			["notes", "string", false],
		]);
		expect(toStageOutputs([])).toBeUndefined();
	});

	it("refuse what collab would", () => {
		const many = Object.fromEntries(Array.from({ length: 13 }, (_, i) => [`f${i}`, { type: "string" as const }]));
		expect(checkWorkflow([{ name: "Build", outputs: { properties: many, order: Object.keys(many), required: [] } }])).toContain("Build: at most 12 outputs");
		expect(checkWorkflow([{ name: "Build", outputs: { properties: { a: { type: "string" } }, order: ["a"], required: ["b"] } }])).toContain("Build: required must name each output once");
		expect(checkWorkflow([{ name: "Build", outputs: { properties: { a: { type: "link" } }, order: ["a"], required: ["a"] } }])).toEqual([]);
	});
});

describe("the pass form", () => {
	it("sends numbers as numbers and leaves empty fields out", () => {
		const outputs = { properties: { pr: { type: "link" as const }, count: { type: "number" as const }, ok: { type: "boolean" as const }, note: { type: "string" as const } }, order: ["pr", "count", "ok", "note"], required: [] };
		expect(formOutput(outputs, { pr: " https://git.example.com/pull/1 ", count: "3", ok: "false", note: "" })).toEqual({ pr: "https://git.example.com/pull/1", count: 3, ok: false });
	});

	it("shows a link by its title, and only an https one as a link", () => {
		expect(shownValue({ url: "https://git.example.com/pull/1", title: "Fix refunds" })).toEqual({ text: "Fix refunds", url: "https://git.example.com/pull/1" });
		expect(shownValue({ url: "javascript:alert(1)" })).toEqual({ text: "javascript:alert(1)", url: undefined });
		expect(shownValue("passed")).toEqual({ text: "passed" });
	});
});
