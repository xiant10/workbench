import { describe, expect, it } from "vitest";
import { personName, withNames } from "./usePeople.ts";

describe("withNames", () => {
	const names: Record<string, string> = { usr_76d4: "Mei Lin", acc_1855: "Quote desk" };
	const nameOf = (id: string) => names[id];

	it("writes a known member's ID as their name", () => {
		expect(withNames("@usr_76d4 Is Contoso on partner tier? cc @acc_1855", nameOf)).toBe("@Mei Lin Is Contoso on partner tier? cc @Quote desk");
	});

	it("leaves an unknown ID and other text alone", () => {
		expect(withNames("@usr_beef and mail@example.com and @Mei", nameOf)).toBe("@usr_beef and mail@example.com and @Mei");
	});
});

describe("personName", () => {
	const t = (text: string, vars?: Record<string, string | number>) => text.replace("{tag}", String(vars?.tag ?? ""));

	it("uses the display name when there is one", () => {
		expect(personName("usr_0d37e6746f29", "Carol Diaz", t as never)).toBe("Carol Diaz");
	});

	it("calls a system actor System, and only an unnamed person or agent Unnamed member", () => {
		expect(personName("system:sweep", undefined, t as never)).toBe("System");
		expect(personName("acc_8aad12", undefined, t as never)).toBe("Unnamed member ad12");
		expect(personName("acc_8aad12", "Builder", t as never)).toBe("Builder");
	});

	it("tells unnamed people apart", () => {
		expect(personName("usr_0d37e6746f29", "", t as never)).toBe("Unnamed member 6f29");
		expect(personName("usr_501eef4c5d73", undefined, t as never)).toBe("Unnamed member 5d73");
	});

	it("marks someone who left, and keeps their name", () => {
		const tf = (text: string, vars?: Record<string, string | number>) => text.replace("{name}", String(vars?.name ?? ""));
		expect(personName("acc_09e772430f0f", "Builder MX69NRUN", tf as never, true)).toBe("Builder MX69NRUN (former)");
		expect(personName("acc_09e772430f0f", "", t as never, true)).toBe("Unnamed member 0f0f");
	});
});
