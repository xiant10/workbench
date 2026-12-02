import { describe, expect, it } from "vitest";
import { onlyFrom } from "./WindDown.tsx";

describe("winding a work group's teammates down", () => {
	const intake = (change: Partial<{ everyone: boolean; units: string[]; work_groups: string[] }>) => ({ user_id: "acc_b", everyone: false, units: [], work_groups: ["lst_1"], ...change });
	it("counts a teammate that takes work only from this work group", () => {
		expect(onlyFrom(intake({}), "lst_1")).toBe(true);
	});
	it("leaves out one that also takes work from elsewhere", () => {
		expect(onlyFrom(intake({ work_groups: ["lst_1", "lst_2"] }), "lst_1")).toBe(false);
		expect(onlyFrom(intake({ units: ["org_1"] }), "lst_1")).toBe(false);
		expect(onlyFrom(intake({ everyone: true }), "lst_1")).toBe(false);
		expect(onlyFrom(intake({ work_groups: ["lst_2"] }), "lst_1")).toBe(false);
	});
});
