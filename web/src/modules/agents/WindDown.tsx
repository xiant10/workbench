import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Archive, Bot } from "lucide-react";
import { useState } from "react";
import { useMemberName } from "../../admin/members.ts";
import { useI18n } from "../../lib/i18n.tsx";
import { Dialog } from "../../lib/ui.tsx";
import { useWorkspace } from "../../shell/workspace.ts";
import type { WorkGroup } from "../collab/api.ts";
import { getIntake, listTeammates, removeTeammate, setTeammatePaused, type Intake, type Teammate } from "./teammates.ts";

/** What becomes of the teammates that work only for a work group being archived. */
export type WindDown = "pause" | "remove" | "keep";

/** Whether an intake takes work from this work group and nowhere else. */
export const onlyFrom = (intake: Intake, workGroup: string) => !intake.everyone && intake.units.length === 0 && intake.work_groups.length === 1 && intake.work_groups[0] === workGroup;

/**
 * The teammates on a work group that take work only from it, for a tenant admin, who alone reads intakes and
 * teammates. Teammates that also take work from elsewhere carry on whatever happens to this work group.
 */
function useOnlyHere(list: WorkGroup) {
	const { isAdmin } = useWorkspace();
	const agents = (list.members ?? []).map((member) => member.user_id).filter((user) => user.startsWith("acc_"));
	return useQuery({
		queryKey: ["wind-down", list.id, agents],
		enabled: isAdmin && agents.length > 0,
		queryFn: async (): Promise<Teammate[]> => {
			const teammates = (await listTeammates()).filter((one) => one.state !== "removed" && agents.includes(one.account));
			const intakes = await Promise.all(teammates.map((one) => getIntake(one.account)));
			return teammates.filter((_, i) => onlyFrom(intakes[i] as Intake, list.id));
		},
	});
}

/**
 * Archive work group, with what becomes of its agent teammates. A tenant admin chooses for those that work only for it:
 * pause them (they and their automations wait, and Resume brings them back), remove them as their page's Remove does
 * (which also ends their runner keys), or keep them. An owner who isn't an admin sees which agents are on it and that an
 * admin can pause them.
 */
export function ArchiveWorkGroupDialog({ list, onArchive, onClose }: { list: WorkGroup; onArchive(): Promise<unknown>; onClose(): void }) {
	const { t, describe } = useI18n();
	const { tenant, isAdmin } = useWorkspace();
	const nameOf = useMemberName();
	const client = useQueryClient();
	const only = useOnlyHere(list);
	const [choice, setChoice] = useState<WindDown>("pause");
	const agents = (list.members ?? []).filter((member) => member.user_id.startsWith("acc_"));
	const affected = isAdmin ? (only.data ?? []) : [];
	const run = useMutation({
		mutationFn: async () => {
			await onArchive();
			if (choice === "pause") for (const one of affected) if (one.state !== "paused") await setTeammatePaused(one, true);
			if (choice === "remove") for (const one of affected) await removeTeammate(tenant, one);
		},
		onSuccess: () => {
			void client.invalidateQueries({ queryKey: ["teammates"] });
			onClose();
		},
	});
	const waiting = isAdmin && agents.length > 0 && only.isPending;
	return (
		<Dialog label={t("Archive this work group?")} onClose={onClose} className="dialog">
			<h2>{t("Archive this work group?")}</h2>
			<p>{t("Nobody can add to it, and it moves to archived work groups. You can restore it.")}</p>
			{list.workflow !== undefined && <p className="quiet">{t("Tasks on its workflow keep moving to their holders.")}</p>}
			{isAdmin && affected.length > 0 && (
				<fieldset className="wind-down" data-testid="wind-down">
					<legend>{t("These agent teammates take work only from this work group:")}</legend>
					<ul className="plain-list">
						{affected.map((one) => (
							<li key={one.account}>
								<Bot size={13} aria-hidden="true" /> {one.title}
								{one.state === "paused" && <span className="quiet"> · {t("Paused")}</span>}
							</li>
						))}
					</ul>
					{(
						[
							["pause", t("Pause them"), t("They and their automations wait. Resume brings them back.")],
							["remove", t("Remove them"), t("As each one's Remove: its account is turned off and its runner keys stop working.")],
							["keep", t("Keep them"), t("They stay as they are.")],
						] as const
					).map(([value, label, hint]) => (
						<label key={value} className="check">
							<input type="radio" name="wind-down" value={value} checked={choice === value} onChange={() => setChoice(value)} />
							<span>
								{label}
								<span className="quiet"> · {hint}</span>
							</span>
						</label>
					))}
				</fieldset>
			)}
			{!isAdmin && agents.length > 0 && (
				<div className="wind-down" data-testid="wind-down">
					<p className="quiet">{t("Its agent teammates stay active: {names}. A tenant admin can pause them.", { names: agents.map((member) => nameOf(member.user_id)).join(t(", ")) })}</p>
				</div>
			)}
			{run.isError && (
				<p className="inline-error" role="alert">
					{describe(run.error)}
				</p>
			)}
			<div className="dialog-actions">
				<button type="button" onClick={onClose}>
					{t("Cancel")}
				</button>
				<button type="button" className="primary" disabled={run.isPending || waiting} onClick={() => run.mutate()}>
					<Archive size={14} aria-hidden="true" /> {t("Archive")}
				</button>
			</div>
		</Dialog>
	);
}
