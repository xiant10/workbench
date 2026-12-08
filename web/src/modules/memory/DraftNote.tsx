import { useQuery } from "@tanstack/react-query";
import { Brain } from "lucide-react";
import { useI18n } from "../../lib/i18n.tsx";
import type { DraftNoteProps } from "../types.ts";
import { getRecord, getTenantView, myTeams } from "./api.ts";
import { becomesSuggestion, type Place, placeOf, recordId } from "./logic.ts";

/** The memory a draft or a done item goes to, as people read it: 我的记忆, the team's name, or 组织记忆. */
export function usePlaceName(place: Place | undefined, teamName?: string): string | undefined {
	const { t } = useI18n();
	const teams = useQuery({ queryKey: ["memory", "my-teams"], queryFn: myTeams, retry: false, staleTime: 60_000, enabled: place?.scope === "team" && teamName === undefined });
	if (place === undefined) return undefined;
	if (place.scope === "person") return t("My memory");
	if (place.scope === "org") return t("Org memory");
	return teamName ?? teams.data?.find((team) => team.ref === place.team)?.name ?? t("A work group");
}

/**
 * On a memory draft or Done-for-you card: which memory it goes to, the record's exact text where the card doesn't
 * show it, and, for a draft that becomes a suggestion, who reviews it.
 */
export function DraftNote({ action, params, object, done }: DraftNoteProps) {
	const { t } = useI18n();
	const id = recordId(object);
	const record = useQuery({ queryKey: ["memory", "record", id], queryFn: () => getRecord(id ?? ""), enabled: id !== undefined, retry: false });
	const view = useQuery({ queryKey: ["memory", "tenant-view"], queryFn: getTenantView, retry: false, staleTime: 60_000, enabled: !done });
	const place = placeOf(action, params, record.data);
	const name = usePlaceName(place, place?.scope === "team" && place.team === record.data?.scope_ref ? record.data?.team_name : undefined);
	if (place === undefined || name === undefined) return null;
	const suggestion = !done && becomesSuggestion(action, place, view.data);
	const text = typeof params?.text === "string" ? undefined : record.data?.text;
	return (
		<div className="memory-note" data-testid="memory-draft-note">
			<p>
				<Brain size={13} aria-hidden="true" /> {action === "memory.share" ? t("Copied to {memory}", { memory: name }) : done ? t("In {memory}", { memory: name }) : t("Goes to {memory}", { memory: name })}
			</p>
			{text !== undefined && <blockquote className="memory-quote">{text}</blockquote>}
			{suggestion && <p className="quiet">{place.scope === "org" ? t("You aren't a curator, so it becomes a suggestion: a curator will review it before assistants use it.") : t("It becomes a suggestion: the team's owners will review it.")}</p>}
		</div>
	);
}
