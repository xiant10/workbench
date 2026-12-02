import { useQuery } from "@tanstack/react-query";
import { Unplug } from "lucide-react";
import { Link } from "react-router-dom";
import { useI18n } from "../../lib/i18n.tsx";
import { useWorkspace } from "../../shell/workspace.ts";
import { connectedRunners, listTeammates } from "../agents/teammates.ts";
import { usePeople } from "./usePeople.ts";

/**
 * The agent teammates whose work only a runner beside the code takes, and that have none connected now. Only a tenant
 * admin can read runners, so for anyone else, and where t10-automations isn't deployed, it's empty.
 */
export function useNoRunner(): Set<string> {
	const runners = useRunners();
	return new Set(Object.entries(runners ?? {}).flatMap(([account, count]) => (count === 0 ? [account] : [])));
}

/** How many runners each teammate that works beside the code has connected, by account; undefined for anyone but an admin. */
export function useRunners(): Record<string, number> | undefined {
	const { isAdmin } = useWorkspace();
	const runners = useQuery({ queryKey: ["connected-runners"], queryFn: connectedRunners, enabled: isAdmin, retry: false, refetchInterval: 15_000 });
	return runners.data;
}

/**
 * Says that work at a stage waits because its holder's runner isn't connected, with a link to the teammate's page,
 * where its runner is set up. Nothing when every holder can take work.
 */
export function RunnerWaiting({ holders, stages, noRunner }: { holders: string[]; stages: string[]; noRunner: Set<string> }) {
	const { t } = useI18n();
	const { path } = useWorkspace();
	const { name } = usePeople();
	const waiting = [...new Set(holders.filter((holder) => noRunner.has(holder)))];
	const teammates = useQuery({ queryKey: ["teammates"], queryFn: listTeammates, enabled: waiting.length > 0, retry: false });
	if (waiting.length === 0) return null;
	return (
		<div className="runner-waiting" role="status">
			<Unplug size={14} aria-hidden="true" />
			<span>
				{waiting.length === 1
					? t("Tasks at {stages} wait: {name} works through a runner beside your code, and none is connected.", { stages: stages.join(", "), name: name(waiting[0] as string) })
					: t("Tasks at {stages} wait: {names} work through a runner beside your code, and none is connected.", { stages: stages.join(", "), names: waiting.map(name).join(", ") })}{" "}
				{waiting.map((account, i) => {
					const teammate = teammates.data?.find((one) => one.account === account && one.state !== "removed");
					return teammate === undefined ? null : (
						<span key={account}>
							{i > 0 && " · "}
							<Link to={path(`teammates/${encodeURIComponent(teammate.id)}`)}>{t("Connect {name}'s runner", { name: name(account) })}</Link>
						</span>
					);
				})}
			</span>
		</div>
	);
}

/** The admin's view of the tenant's agent teammates, by account, to link a member to its teammate page. */
export function useTeammates() {
	const { isAdmin } = useWorkspace();
	const teammates = useQuery({ queryKey: ["teammates"], queryFn: listTeammates, enabled: isAdmin, retry: false, staleTime: 60_000 });
	return new Map((teammates.data ?? []).filter((one) => one.state !== "removed").map((one) => [one.account, one]));
}
