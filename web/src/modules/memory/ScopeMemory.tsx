import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { useI18n } from "../../lib/i18n.tsx";
import { Skeleton } from "../../lib/ui.tsx";
import { useWorkspace } from "../../shell/workspace.ts";
import { type Kind, type Listing, listMemory, type NewRecord, type Verb } from "./api.ts";
import { canEdit, canRestore, canRetire, sections, type Viewer } from "./logic.ts";
import { KindFilter, RecordForm, RecordRow, Who } from "./Records.tsx";

/**
 * A team's or the org's memory: its active records, filterable by kind, a form to add one, and for reviewers the
 * suggestions to review and what was retired. `reviewer` is what the hosting page knows: the team's owner, or a curator.
 */
export function ScopeMemory({ listing, add, reviewer, canAdd = true }: { listing: Listing; add: Omit<NewRecord, "text">; reviewer: boolean; canAdd?: boolean }) {
	const { t, describe } = useI18n();
	const { me } = useWorkspace();
	const [kind, setKind] = useState<Kind | "">("");
	const viewer: Viewer = { user: me.user_id, reviewer };
	const key = listing.scope === "team" ? listing.team : listing.scope;
	const records = useQuery({ queryKey: ["memory", "list", key], queryFn: () => listMemory(listing, ["active", "suggested", "retired"]), retry: false });
	if (records.isPending) return <Skeleton rows={3} />;
	if (records.isError) return <p className="inline-error" role="alert">{describe(records.error)}</p>;
	const parts = sections(records.data, viewer, kind);
	const verbsOf = (record: (typeof records.data)[number]): Verb[] => [...(canRetire(record, viewer) ? (["retire"] as Verb[]) : []), ...(canRestore(record, viewer) ? (["restore"] as Verb[]) : [])];
	return (
		<div className="memory-scope">
			{parts.suggestions.length > 0 && (
				<section aria-labelledby={`memory-review-${key}`}>
					<h3 id={`memory-review-${key}`}>
						{t("Suggestions to review")} <span className="badge">{parts.suggestions.length}</span>
					</h3>
					<ul className="rows memory-list">
						{parts.suggestions.map((record) => (
							<RecordRow key={record.id} record={record} actions={{ verbs: ["reject", "accept"] }}>
								<span className="quiet">
									{t("Suggested by")} <Who id={record.author} />
								</span>
							</RecordRow>
						))}
					</ul>
				</section>
			)}
			{canAdd && <RecordForm add={add} />}
			<div className="memory-toolbar">
				<h3>{t("Memory")}</h3>
				<KindFilter value={kind} onChange={setKind} />
			</div>
			<ul className="rows memory-list" aria-label={t("Memory")} data-empty={t("Nothing remembered yet.")}>
				{parts.active.map((record) => (
					<RecordRow key={record.id} record={record} actions={{ edit: canEdit(record, viewer), verbs: verbsOf(record) }} />
				))}
			</ul>
			{parts.mine.length > 0 && (
				<>
					<h3>{t("Your suggestions")}</h3>
					<ul className="rows memory-list">
						{parts.mine.map((record) => (
							<RecordRow key={record.id} record={record} actions={{ verbs: ["withdraw"] }} />
						))}
					</ul>
				</>
			)}
			{parts.retired.length > 0 && (
				<details className="memory-retired">
					<summary>{t("Retired ({n})", { n: parts.retired.length })}</summary>
					<ul className="rows memory-list">
						{parts.retired.map((record) => (
							<RecordRow key={record.id} record={record} actions={{ verbs: verbsOf(record) }} />
						))}
					</ul>
				</details>
			)}
		</div>
	);
}
