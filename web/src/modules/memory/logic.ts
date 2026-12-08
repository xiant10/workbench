/**
 * What the memory screens decide, as plain functions over t10-memory's answers, so they're tested without a browser.
 * Memory itself decides every call; these only choose what to offer.
 */
import type { Kind, MemoryRecord, Scope, Suggestion, TenantView } from "./api.ts";

export const TEAM_PREFIX = "collab:work_group:";
export const teamRef = (id: string) => `${TEAM_PREFIX}${id}`;
export const teamOf = (ref: string) => (ref.startsWith(TEAM_PREFIX) ? ref.slice(TEAM_PREFIX.length) : undefined);

/** Who's looking, as the page hosting the list knows: `reviewer` owns the team, curates the org, or answers for the agent. */
export type Viewer = { user: string; reviewer: boolean };

/** Edit and pin: a reviewer any record, anyone else only what they added. */
export function canEdit(record: MemoryRecord, viewer: Viewer): boolean {
	if (record.state !== "active") return false;
	return viewer.reviewer || record.author === viewer.user;
}

/** Retire a team or org record: as for editing. Restore one retired: reviewers only, as memory allows the author only to retire. */
export function canRetire(record: MemoryRecord, viewer: Viewer): boolean {
	return record.scope !== "person" && canEdit(record, viewer);
}

export function canRestore(record: MemoryRecord, viewer: Viewer): boolean {
	return record.scope !== "person" && record.state === "retired" && viewer.reviewer;
}

/** A shared scope's list, by what a viewer sees: active records (by kind when asked), suggestions and retired ones for reviewers. */
export function sections(records: MemoryRecord[], viewer: Viewer, kind: Kind | "" = "") {
	return {
		active: records.filter((r) => r.state === "active" && (kind === "" || r.kind === kind)),
		suggestions: viewer.reviewer ? records.filter((r) => r.state === "suggested") : [],
		/** The viewer's own open suggestions, which a reviewer sees with the rest. */
		mine: viewer.reviewer ? [] : records.filter((r) => r.state === "suggested" && r.author === viewer.user),
		retired: viewer.reviewer ? records.filter((r) => r.state === "retired") : [],
	};
}

/** Where a draft or record goes: a scope, with the team's reference for a team. */
export type Place = { scope: Scope; team?: string };

/**
 * Where a memory draft goes. `remember` and `suggest` name it in their params, `share` names where it's copied to,
 * and the rest act on a record, which `record` is when it was read.
 */
export function placeOf(action: string, params: Record<string, unknown> | undefined, record?: Pick<MemoryRecord, "scope" | "scope_ref">): Place | undefined {
	const named = params?.scope;
	if ((action === "memory.remember" || action === "memory.suggest" || action === "memory.share") && isScope(named)) {
		return named === "team" && typeof params?.team === "string" ? { scope: "team", team: params.team } : { scope: named };
	}
	if (record === undefined) return undefined;
	return record.scope === "team" ? { scope: "team", team: record.scope_ref } : { scope: record.scope };
}

const isScope = (value: unknown): value is Scope => value === "person" || value === "team" || value === "org";

/** The id in a memory record's ontology reference, `memory:memory:<id>`. */
export function recordId(ref: string | undefined): string | undefined {
	return ref?.startsWith("memory:memory:") ? ref.slice("memory:memory:".length) : undefined;
}

/**
 * Whether confirming a draft makes a suggestion rather than a record: anything to the org from someone who isn't a
 * curator, and `suggest` always. A team's members add to it directly.
 */
export function becomesSuggestion(action: string, place: Place | undefined, view: Pick<TenantView, "curator"> | undefined): boolean {
	if (place === undefined) return false;
	if (action === "memory.suggest") return place.scope !== "person";
	if (action !== "memory.remember" && action !== "memory.share") return false;
	return place.scope === "org" && view?.curator !== true;
}

/** Where a suggestion is reviewed: a team's memory tab, the org's in Administration, or an agent account's memory page. */
export type ReviewPlace = { key: string; kind: Scope; ref: string; name?: string; to: string; suggestions: Suggestion[] };

export function reviewPlaces(suggestions: Suggestion[], me: string): ReviewPlace[] {
	const places = new Map<string, ReviewPlace>();
	for (const suggestion of suggestions) {
		const place: Omit<ReviewPlace, "suggestions"> =
			suggestion.scope === "team"
				? { key: `team:${suggestion.scope_ref}`, kind: "team", ref: suggestion.scope_ref, ...(suggestion.team_name ? { name: suggestion.team_name } : {}), to: `work-groups/${encodeURIComponent(teamOf(suggestion.scope_ref) ?? suggestion.scope_ref)}?view=memory` }
				: suggestion.scope === "org"
					? { key: "org", kind: "org", ref: "", to: "admin?tab=memory" }
					: { key: `person:${suggestion.for ?? me}`, kind: "person", ref: suggestion.for ?? me, to: suggestion.for === undefined ? "settings" : `memory/agents/${encodeURIComponent(suggestion.for)}` };
		const found = places.get(place.key);
		if (found) found.suggestions.push(suggestion);
		else places.set(place.key, { ...place, suggestions: [suggestion] });
	}
	return [...places.values()];
}

/** The session metadata that turns memory off or back on, keeping everything else it holds. */
export function withMemory(metadata: Record<string, unknown> | undefined, off: boolean): Record<string, unknown> {
	return { ...(metadata ?? {}), memory: off ? "off" : "on" };
}

export const memoryOff = (metadata: { memory?: unknown } | undefined) => metadata?.memory === "off";

/** Whether a record's source conversation can still be opened here: it came from one, and that one is listed. */
export function sourceSession(record: MemoryRecord, listed: ReadonlySet<string>): string | undefined {
	return record.source === "conversation" && record.source_session !== undefined && listed.has(record.source_session) ? record.source_session : undefined;
}
