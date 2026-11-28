/**
 * What agents did for the person through every module's ontology (the workspace's contracts/ontology), in one place:
 * drafts to confirm, and undoable actions an agent already took, to undo. Plain functions over the web kit's client,
 * so they're tested without a browser; Drafts.tsx draws them.
 */
import { ApiError } from "../kit/api.ts";
import type { Descriptor, OntologyClient, Proposal, ResolvedObject, Undoable } from "../kit/ontology.ts";

export interface Draft {
	module: string;
	descriptor: Descriptor;
	proposal: Proposal;
	/** The record it acts on, when that resolved; absent for a create, or a record the person can't read now. */
	resolved?: ResolvedObject;
}

/** An undoable action an agent took for the person, which they can undo until it expires. */
export interface Done {
	module: string;
	descriptor: Descriptor;
	undo: Undoable;
	resolved?: ResolvedObject;
}

export interface Drafts {
	/** Newest first. */
	drafts: Draft[];
	/** What agents did that the person can still undo, newest first. What they did themselves isn't here. */
	done: Done[];
	/** Modules that list the ontology but didn't answer, so the person knows some drafts may be missing. */
	failed: string[];
}

/**
 * Loads each module that lists `ontology`: its drafts, what agents did that can still be undone, and the records
 * they're about. A module that fails is named, not fatal. With `object`, only those about that record.
 */
export async function loadDrafts(client: OntologyClient, object?: string): Promise<Drafts> {
	const loaded = await client.load();
	const failed = [...loaded.unavailable];
	const drafts: Draft[] = [];
	const done: Done[] = [];
	const about = (ref?: string) => object === undefined || ref === object;
	for (const [module, descriptor] of Object.entries(loaded.descriptors).sort(([a], [b]) => a.localeCompare(b))) {
		try {
			const [proposals, undos] = await Promise.all([client.proposals(module), client.undos(module)]);
			for (const proposal of proposals) if (about(proposal.object)) drafts.push({ module, descriptor, proposal });
			for (const undo of undos) if (undo.agent && about(undo.object)) done.push({ module, descriptor, undo });
		} catch {
			failed.push(module);
		}
	}
	drafts.sort((a, b) => Date.parse(b.proposal.created_at) - Date.parse(a.proposal.created_at));
	done.sort((a, b) => Date.parse(b.undo.created_at) - Date.parse(a.undo.created_at));
	const refs = [...new Set([...drafts.map((d) => d.proposal.object), ...done.map((d) => d.undo.object)].filter((ref): ref is string => ref !== undefined))];
	if (refs.length > 0) {
		try {
			const resolved = new Map((await client.resolve(refs)).objects.map((found) => [found.ref, found]));
			for (const draft of drafts) if (draft.proposal.object) draft.resolved = resolved.get(draft.proposal.object);
			for (const item of done) if (item.undo.object) item.resolved = resolved.get(item.undo.object);
		} catch {
			// Each still shows its reference.
		}
	}
	return { drafts, done, failed: failed.sort() };
}

/** What undoing did: it's undone (or already was, or its time ran out, so it's gone either way), or the module refused. */
export type Undone = { done: true } | { done: false; conflict: true };

/**
 * Undoes what an agent did, as the person. A later change that depends on it (in collab: someone else is on the task)
 * is undo_conflict, and the card says so. One already undone, or past its time, has left the list, so it's done here.
 */
export async function undoDone(client: OntologyClient, item: Done): Promise<Undone> {
	try {
		await client.undo(item.module, item.undo.id);
		return { done: true };
	} catch (error) {
		if (!(error instanceof ApiError)) throw error;
		if (error.code === "undo_conflict") return { done: false, conflict: true };
		if (error.code === "undone" || error.code === "undo_expired") return { done: true };
		throw error;
	}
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
