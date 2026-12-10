import { useQuery } from "@tanstack/react-query";
import { useCallback, useSyncExternalStore } from "react";
import { useI18n } from "../../lib/i18n.tsx";
import { displayName, useWorkspace } from "../../shell/workspace.ts";
import { findPeople, listUnits, peopleNames } from "./api.ts";
import { nameStore } from "./names.ts";

/**
 * A comment with each `@<member ID>` written as `@<name>`, for comments from before collab began writing names. An ID
 * with no name stays as written.
 */
export function withNames(body: string, nameOf: (id: string) => string | undefined): string {
	return body.replace(/@((?:usr|acc)_[0-9A-Za-z]+)/g, (mention, id: string) => {
		const name = nameOf(id);
		return name ? `@${name}` : mention;
	});
}

/** An actor that is neither a person (usr_) nor an agent account (acc_), such as collab's sweeper, system:sweep. */
export function isSystem(id: string): boolean {
	return id !== "" && !id.startsWith("usr_") && !id.startsWith("acc_");
}

/**
 * What to call a person: their display name, or for someone with none (an account made without one, or not in the
 * directory page read here) a stand-in that differs from person to person, so two of them never look the same.
 */
export function personName(id: string, displayName: string | undefined, t: ReturnType<typeof useI18n>["t"], former = false): string {
	if (isSystem(id)) return t("System");
	if (!displayName) return t("Unnamed member {tag}", { tag: id.replace(/^(usr|acc)_/, "").slice(-4) });
	// Someone who left, or a retired agent teammate, keeps their name, marked so nobody takes them for a current member.
	return former ? t("{name} (former)", { name: displayName }) : displayName;
}

/**
 * Names for the IDs collab returns: current members from the directory, read once a minute, and anyone it doesn't list,
 * such as someone who left or a retired agent teammate, by ID from collab's names route.
 */
export function usePeople() {
	const { t } = useI18n();
	const { me, tenant } = useWorkspace();
	const people = useQuery({ queryKey: ["people", tenant], queryFn: () => findPeople(""), staleTime: 60_000 });
	const units = useQuery({ queryKey: ["units", tenant], queryFn: listUnits, staleTime: 60_000 });
	const store = nameStore(tenant, peopleNames);
	const version = useSyncExternalStore(store.subscribe, store.snapshot);
	const name = useCallback(
		(id: string) => {
			if (id === me.user_id) return displayName(me);
			// A system actor is never a member, so collab's names route isn't asked for it.
			if (isSystem(id)) return personName(id, undefined, t);
			const current = people.data?.find((person) => person.user_id === id);
			// While the directory loads, a current member isn't asked for by ID.
			if (current !== undefined || (people.data === undefined && !people.isError) || id === "") return personName(id, current?.display_name, t);
			const named = store.get(id);
			return personName(id, named?.display_name, t, named?.former === true);
		},
		// version changes when a name read by ID arrives.
		[me, people.data, t, store, version],
	);
	const unit = useCallback((id: string) => units.data?.find((item) => item.id === id)?.name ?? "", [units.data]);
	const named = useCallback(
		(body: string) => withNames(body, (id) => (id === me.user_id ? displayName(me) : (people.data?.find((person) => person.user_id === id)?.display_name ?? (people.data === undefined ? undefined : store.get(id)?.display_name)))),
		[me, people.data, store, version],
	);
	return { people: people.data ?? [], name, unit, named };
}
