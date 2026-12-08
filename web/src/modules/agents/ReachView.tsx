import { useQuery } from "@tanstack/react-query";
import { Compass } from "lucide-react";
import { Link } from "react-router-dom";
import { listAssignments } from "../../admin/api.ts";
import { listConnections, listConnectors } from "../../connectors/api.ts";
import { useI18n } from "../../lib/i18n.tsx";
import { Empty, Skeleton } from "../../lib/ui.tsx";
import { useWorkspace } from "../../shell/workspace.ts";
import { listTools } from "../../skills/api.ts";
import { type AgentConfigContent, getPolicy } from "./api.ts";
import { type ReachConnector, type ReachRow, type Verdict, reach } from "./reach.ts";

type VerdictKind = Verdict["kind"];

const LABELS: Record<VerdictKind, string> = {
	kept: "Kept on by the platform",
	off: "Off in this agent",
	denied: "Denied by policy",
	not_for_teammate: "Not for a teammate",
	approve: "Needs approval",
	connect: "Needs connecting",
	offered: "Offered",
};

/**
 * 能做什么: every tool the agent has, and whether it will be offered, with where each "no" was set. It reads each owner
 * with the admin's token and decides nothing: the harness and the tool gateway enforce.
 */
export function ReachView({
	agent,
	surface,
	content,
	published,
	keep,
	account,
	known,
	onOpenTools,
}: {
	agent: string;
	surface: "agent" | "teammate";
	content: AgentConfigContent;
	published: AgentConfigContent;
	keep: string[];
	/** A teammate's agent account, whose roles are listed beside the view. */
	account?: string;
	known?: string[];
	onOpenTools(): void;
}) {
	const { t } = useI18n();
	const { path, tenant } = useWorkspace();
	const tools = useQuery({ queryKey: ["skill-tools", agent], queryFn: () => listTools(agent), retry: false });
	// A tenant without a policy, or whose policy can't be read, has no rules to show.
	const policy = useQuery({ queryKey: ["agent-policy"], queryFn: getPolicy, retry: false });
	const connectors = useQuery({ queryKey: ["connectors"], queryFn: listConnectors, retry: false });
	const connections = useQuery({ queryKey: ["connections"], queryFn: listConnections, retry: false, enabled: surface === "agent" });
	const roles = useQuery({ queryKey: ["role-assignments", account], queryFn: () => listAssignments(tenant, account!), enabled: account !== undefined, retry: false });

	if (tools.isPending) return <Skeleton rows={3} />;
	if (tools.isError) return <Empty icon={Compass} title={t("This agent's tools can't be listed right now.")} />;
	const assigned: ReachConnector[] = (connectors.data?.connectors ?? [])
		.filter((c) => c.state === "published" && (c.live?.agents ?? []).includes(agent))
		.map((c) => ({ id: c.id, name: c.name, title: c.title, perPerson: c.live?.auth.kind === "oauth_user", connected: connections.data?.find((each) => each.id === c.id)?.connected }));
	const rows = reach({
		agent,
		surface,
		tools: tools.data.flatMap((tool) => (typeof tool.owner === "string" && tool.owner !== "" ? [{ owner: tool.owner, tool: tool.tool, server: tool.server, description: tool.description }] : [])),
		content,
		published,
		keep,
		rules: policy.data?.policy.rules ?? [],
		connectors: assigned,
		known,
	});
	const offered = countOf(rows).on;
	const owners = [...new Set(rows.map((row) => row.owner))];
	const activeRoles = (roles.data ?? []).filter((role) => role.status === "active");
	return (
		<div className="card" data-testid="agent-reach">
			<h2>
				<Compass size={16} aria-hidden="true" /> {t("What it can do")}
			</h2>
			<p className="quiet">{t("{offered} of {all} tools offered. Each one that isn't says why, and links to where that was set.", { offered, all: rows.length })}</p>
			{policy.isError && <p className="quiet">{t("Your policy can't be read right now, so its rules aren't shown.")}</p>}
			{account !== undefined && (
				<p className="quiet" data-testid="agent-reach-roles">
					{activeRoles.length === 0 ? t("Business roles: none.") : t("Business roles: {roles}.", { roles: activeRoles.map((role) => role.role_name).join(", ") })}{" "}
					{t("Each module checks them on every record, so a tool that's offered can still be refused on a record its roles don't reach.")}
				</p>
			)}
			{owners.map((owner) => (
				<details key={owner} className="reach-group">
					<summary>
						{owner} <span className="quiet">{t("{on} of {all} on", countOf(rows.filter((row) => row.owner === owner)))}</span>
					</summary>
					<ul className="plain-list">
						{rows
							.filter((row) => row.owner === owner)
							.map((row) => (
								<li key={row.key} data-testid={`reach-${row.key}`} data-verdict={row.verdict.kind}>
									<code>{row.tool}</code> <VerdictPill row={row} onOpenTools={onOpenTools} policyPath={`${path("admin")}?tab=agents`} connectorPath={(id) => path(`connectors/${encodeURIComponent(id)}`)} />
									{row.changed && <span className="pill">{t("Draft change")}</span>}
									{row.isNew && <span className="pill warn">{t("New since the last publish")}</span>}
								</li>
							))}
					</ul>
				</details>
			))}
		</div>
	);
}

/** Tools that will be offered, with or without an approval, out of all of them. */
const OFFERED = new Set<Verdict["kind"]>(["offered", "kept", "approve"]);
const countOf = (rows: ReachRow[]) => ({ on: rows.filter((row) => OFFERED.has(row.verdict.kind)).length, all: rows.length });

function VerdictPill({ row, onOpenTools, policyPath, connectorPath }: { row: ReachRow; onOpenTools(): void; policyPath: string; connectorPath(id: string): string }) {
	const { t } = useI18n();
	const v = row.verdict;
	const label = t(LABELS[v.kind]);
	const tone = v.kind === "offered" || v.kind === "kept" ? "pill" : "pill warn";
	const some = "partial" in v && v.partial ? ` ${t("(some runs)")}` : "";
	switch (v.kind) {
		case "off":
		case "kept":
			return (
				<button type="button" className={`link ${tone}`} onClick={onOpenTools}>
					{label}
				</button>
			);
		case "denied":
			return (
				<Link className={tone} to={policyPath}>
					{label} · {t("rule {rule}", { rule: v.rule })}
					{some}
				</Link>
			);
		case "approve":
			return (
				<Link className={tone} to={policyPath}>
					{label} · {v.approvers.map((who) => approverLabel(who, t)).join(", ")}
					{some}
				</Link>
			);
		case "not_for_teammate":
		case "connect":
			return (
				<Link className={tone} to={connectorPath(v.connector)}>
					{label}
				</Link>
			);
		default:
			return <span className={tone}>{label}</span>;
	}
}

function approverLabel(who: string, t: ReturnType<typeof useI18n>["t"]): string {
	if (who === "admins") return t("an admin");
	if (who === "manager") return t("its manager");
	if (who === "principal" || who === "owners") return t("the run's person");
	return who;
}
