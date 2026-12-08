import { useQuery } from "@tanstack/react-query";
import { ChevronLeft, LockKeyhole } from "lucide-react";
import { Link, useParams } from "react-router-dom";
import { ApiError } from "../../lib/api.ts";
import { useI18n } from "../../lib/i18n.tsx";
import { Empty, Skeleton } from "../../lib/ui.tsx";
import { useWorkspace } from "../../shell/workspace.ts";
import type { RecordPanelProps } from "../types.ts";
import { listMemory } from "./api.ts";
import { RecordRow, Who } from "./Records.tsx";

const refused = (error: unknown) => error instanceof ApiError && (error.status === 403 || error.status === 404);

/**
 * An agent teammate's 记忆, for its manager and tenant admins: what it remembers, with Forget, and its suggestions for
 * itself, with Accept and Reject. Memory decides who may see it; anyone else sees nothing here.
 */
export function AgentMemory({ id }: Pick<RecordPanelProps, "id">) {
	const { t, describe } = useI18n();
	const records = useQuery({ queryKey: ["memory", "list", "agent", id], queryFn: () => listMemory({ scope: "person", owner: id }, ["active", "suggested"]), retry: false });
	if (records.isError && refused(records.error)) return null;
	const suggestions = records.data?.filter((record) => record.state === "suggested") ?? [];
	const active = records.data?.filter((record) => record.state === "active") ?? [];
	return (
		<section className="card memory-panel" data-testid="agent-memory" aria-labelledby={`agent-memory-${id}`}>
			<h2 id={`agent-memory-${id}`}>{t("Memory")}</h2>
			<p className="quiet">{t("What this agent remembers in its own runs. It only suggests; its manager decides.")}</p>
			{records.isPending && <Skeleton rows={2} />}
			{records.isError && <p className="inline-error" role="alert">{describe(records.error)}</p>}
			{suggestions.length > 0 && (
				<>
					<h3>
						{t("Suggestions to review")} <span className="badge">{suggestions.length}</span>
					</h3>
					<ul className="rows memory-list">
						{suggestions.map((record) => (
							<RecordRow key={record.id} record={record} actions={{ verbs: ["reject", "accept"] }} />
						))}
					</ul>
				</>
			)}
			{records.isSuccess && (
				<ul className="rows memory-list" aria-label={t("Memory")} data-empty={t("Nothing remembered yet.")}>
					{active.map((record) => (
						<RecordRow key={record.id} record={record} actions={{ verbs: ["forget"] }} />
					))}
				</ul>
			)}
		</section>
	);
}

/** `/t/<tenant>/memory/agents/<account>`: an agent account's memory, where its manager reviews it from Home. */
export function AgentMemoryPage() {
	const { account = "" } = useParams();
	const { t } = useI18n();
	const { path } = useWorkspace();
	const records = useQuery({ queryKey: ["memory", "list", "agent", account], queryFn: () => listMemory({ scope: "person", owner: account }, ["active", "suggested"]), retry: false });
	return (
		<div className="page">
			<Link className="crumb" to={path("memory/review")}>
				<ChevronLeft size={16} aria-hidden="true" />
				{t("Memory suggestions to review")}
			</Link>
			<header className="page-head">
				<h1>
					<Who id={account} />
				</h1>
			</header>
			{records.isError && refused(records.error) ? <Empty icon={LockKeyhole} title={t("Only this agent's manager and tenant admins see its memory.")} /> : records.isPending ? <Skeleton rows={3} /> : <AgentMemory id={account} />}
		</div>
	);
}
