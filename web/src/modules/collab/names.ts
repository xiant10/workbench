import { ApiError } from "../../lib/api.ts";
import type { Named } from "./api.ts";

/** How long a name is kept before it's read again. */
export const NAME_TTL_MS = 5 * 60_000;
/** How many IDs one read of collab's names route takes. */
export const NAME_BATCH = 100;

type Entry = { named?: Named; at: number };

/**
 * Names for member IDs that the people search doesn't list: people who left and retired agent teammates, which keep their
 * names (t10-collab's `GET /v1/people/names`). Asking for an ID queues it; the queue is read in batches of 100 once the
 * current render is done, and listeners hear when names arrive. A collab without the route answers 404, and then nothing
 * more is asked.
 */
export class NameStore {
	private readonly entries = new Map<string, Entry>();
	private readonly queued = new Set<string>();
	private readonly listeners = new Set<() => void>();
	private scheduled = false;
	private unsupported = false;
	version = 0;

	constructor(
		private readonly read: (ids: string[]) => Promise<Named[]>,
		private readonly now: () => number = Date.now,
		private readonly schedule: (run: () => void) => void = (run) => queueMicrotask(run),
	) {}

	/** The name read for this ID, if one was; asks for it when it's missing or old. */
	get(id: string): Named | undefined {
		const entry = this.entries.get(id);
		if (!this.unsupported && (entry === undefined || this.now() - entry.at >= NAME_TTL_MS)) this.ask(id);
		return entry?.named;
	}

	subscribe = (listener: () => void) => {
		this.listeners.add(listener);
		return () => void this.listeners.delete(listener);
	};

	snapshot = () => this.version;

	private ask(id: string) {
		if (this.queued.has(id)) return;
		this.queued.add(id);
		if (this.scheduled) return;
		this.scheduled = true;
		this.schedule(() => void this.flush());
	}

	/** Reads every queued ID, a batch at a time. */
	async flush(): Promise<void> {
		this.scheduled = false;
		const ids = [...this.queued];
		for (let start = 0; start < ids.length; start += NAME_BATCH) {
			const batch = ids.slice(start, start + NAME_BATCH);
			try {
				const found = new Map((await this.read(batch)).map((named) => [named.user_id, named]));
				const at = this.now();
				// An ID the route leaves out was never a member here: it's kept, without a name, so it isn't asked again soon.
				for (const id of batch) this.entries.set(id, { named: found.get(id), at });
			} catch (error) {
				if (error instanceof ApiError && error.status === 404) this.unsupported = true;
				// Anything else is asked again on a later render, after a short wait.
				else for (const id of batch) this.entries.set(id, { named: this.entries.get(id)?.named, at: this.now() - NAME_TTL_MS + 30_000 });
			} finally {
				for (const id of batch) this.queued.delete(id);
			}
		}
		this.version++;
		for (const listener of this.listeners) listener();
	}
}

const stores = new Map<string, NameStore>();

/** The tenant's name store, made on first use. */
export function nameStore(tenant: string, read: (ids: string[]) => Promise<Named[]>): NameStore {
	let store = stores.get(tenant);
	if (store === undefined) {
		store = new NameStore(read);
		stores.set(tenant, store);
	}
	return store;
}
