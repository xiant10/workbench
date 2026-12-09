import { describe, expect, it } from "vitest";
import { ApiError } from "../../lib/api.ts";
import type { Named } from "./api.ts";
import { NAME_TTL_MS, NameStore } from "./names.ts";

const builder: Named = { user_id: "acc_builder", display_name: "Builder", agent: true, former: true };
const ada: Named = { user_id: "usr_ada", display_name: "Ada", agent: false, former: false };

function setup(read: (ids: string[]) => Promise<Named[]>) {
	let now = 1_000_000;
	const runs: (() => void)[] = [];
	const store = new NameStore(read, () => now, (run) => runs.push(run));
	return { store, tick: (ms: number) => (now += ms), runs };
}

describe("NameStore", () => {
	it("reads every ID asked in one render in one batch, and remembers who was never a member", async () => {
		const reads: string[][] = [];
		const { store, runs } = setup(async (ids) => {
			reads.push(ids);
			return [builder, ada].filter((named) => ids.includes(named.user_id));
		});
		let heard = 0;
		store.subscribe(() => heard++);
		expect(store.get("acc_builder")).toBeUndefined();
		store.get("usr_ada");
		store.get("usr_stranger");
		store.get("acc_builder");
		expect(runs).toHaveLength(1);
		await store.flush();
		expect(reads).toEqual([["acc_builder", "usr_ada", "usr_stranger"]]);
		expect(heard).toBe(1);
		expect(store.get("acc_builder")).toEqual(builder);
		expect(store.get("usr_ada")?.former).toBe(false);
		expect(store.get("usr_stranger")).toBeUndefined();
		expect(runs).toHaveLength(1);
	});

	it("reads a name again once it's old", async () => {
		let reads = 0;
		const { store, tick, runs } = setup(async () => (reads++, [builder]));
		store.get("acc_builder");
		await store.flush();
		tick(NAME_TTL_MS);
		expect(store.get("acc_builder")).toEqual(builder);
		expect(runs).toHaveLength(2);
		await store.flush();
		expect(reads).toBe(2);
	});

	it("splits more than 100 IDs into batches", async () => {
		const sizes: number[] = [];
		const { store } = setup(async (ids) => (sizes.push(ids.length), []));
		for (let i = 0; i < 150; i++) store.get(`usr_${i}`);
		await store.flush();
		expect(sizes).toEqual([100, 50]);
	});

	it("stops asking when collab has no names route", async () => {
		const { store, runs } = setup(async () => {
			throw new ApiError(404, "not_found", "no route");
		});
		store.get("acc_builder");
		await store.flush();
		store.get("acc_builder");
		store.get("usr_other");
		expect(runs).toHaveLength(1);
	});
});
