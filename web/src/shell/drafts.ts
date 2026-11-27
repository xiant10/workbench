/**
 * Every module's drafts, for the person to confirm in one place: what an agent proposed for them through a module's
 * ontology (the workspace's contracts/ontology). Plain functions over the web kit's client, so they're tested without a
 * browser; Drafts.tsx draws them.
 */
import { ApiError } from "../kit/api.ts";
import type { Descriptor, OntologyClient, Proposal, ResolvedObject } from "../kit/ontology.ts";

export interface Draft {
	module: string;
	descriptor: Descriptor;
	proposal: Proposal;
	/** The record it acts on, when that resolved; absent for a create, or a record the person can't read now. */
	resolved?: ResolvedObject;
}

export interface Drafts {
	/** Newest first. */
	drafts: Draft[];
	/** Modules that list the ontology but didn't answer, so the person knows some drafts may be missing. */
	failed: string[];
}

/**
 * Loads each module that lists `ontology`, its drafts, and the records they act on. A module that fails is named, not
 * fatal. With `object`, only the drafts about that record.
 */
export async function loadDrafts(client: OntologyClient, object?: string): Promise<Drafts> {
	const loaded = await client.load();
	const failed = [...loaded.unavailable];
	const drafts: Draft[] = [];
	for (const [module, descriptor] of Object.entries(loaded.descriptors).sort(([a], [b]) => a.localeCompare(b))) {
		try {
			for (const proposal of await client.proposals(module)) {
				if (object === undefined || proposal.object === object) drafts.push({ module, descriptor, proposal });
			}
		} catch {
			failed.push(module);
		}
	}
	drafts.sort((a, b) => Date.parse(b.proposal.created_at) - Date.parse(a.proposal.created_at));
	const refs = [...new Set(drafts.flatMap((draft) => (draft.proposal.object ? [draft.proposal.object] : [])))];
	if (refs.length > 0) {
		try {
			const resolved = new Map((await client.resolve(refs)).objects.map((found) => [found.ref, found]));
			for (const draft of drafts) if (draft.proposal.object) draft.resolved = resolved.get(draft.proposal.object);
		} catch {
			// A draft still shows its reference.
		}
	}
	return { drafts, failed: failed.sort() };
}

/** What confirming did: it's done, or the record changed since the draft, with the revision to confirm it anyway. */
export type Confirmed = { done: true } | { done: false; stale: true; revision: number };

/**
 * Confirms a draft as the person. When its record changed since it was drafted, the module refuses with stale_revision;
 * this answers the record's current revision, which `revision` takes to confirm it anyway.
 */
export async function confirmDraft(client: OntologyClient, draft: Draft, revision?: number): Promise<Confirmed> {
	try {
		await client.confirm(draft.module, draft.proposal.id, revision === undefined ? {} : { revision });
		return { done: true };
	} catch (error) {
		if (!(error instanceof ApiError) || error.code !== "stale_revision" || !draft.proposal.object) throw error;
		const current = await client.get(draft.proposal.object);
		return { done: false, stale: true, revision: current.revision };
	}
}

/** The ID in a person reference, auth:user:<id>, or undefined for any other value. */
export function personID(value: unknown): string | undefined {
	return typeof value === "string" && value.startsWith("auth:user:") ? value.slice("auth:user:".length) : undefined;
}
