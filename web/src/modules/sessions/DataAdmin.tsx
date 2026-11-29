import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { listMembers } from "../../admin/api.ts";
import { nameOf } from "../../admin/org.ts";
import { ApiError } from "../../lib/api.ts";
import { useI18n } from "../../lib/i18n.tsx";
import { Setting, useFeedback } from "../../lib/ui.tsx";
import { useWorkspace } from "../../shell/workspace.ts";
import { deleteMember, downloadExport, getRetention, liftHold, listDeletions, listHolds, placeHold, setRetention } from "./api.ts";

const KEEP_OPTIONS = [null, 30, 90, 180, 365, 730] as const;

/**
 * Administration → Data: how long the tenant's conversations are kept, legal holds, deleting a member's conversations,
 * and exports. Everything here goes to t10-sessions through the module proxy; changes need a recent second factor.
 */
export function DataAdmin() {
	const { t, describe } = useI18n();
	const { tenant } = useWorkspace();
	const client = useQueryClient();
	const { confirm, toast } = useFeedback();
	const members = useQuery({ queryKey: ["org", tenant, "members"], queryFn: () => listMembers(tenant), staleTime: 300_000 });
	const retention = useQuery({ queryKey: ["archive", tenant, "retention"], queryFn: getRetention });
	const holds = useQuery({ queryKey: ["archive", tenant, "holds"], queryFn: listHolds });
	const deletions = useQuery({ queryKey: ["archive", tenant, "deletions"], queryFn: listDeletions, refetchInterval: 10_000 });
	const [member, setMember] = useState("");
	const [reason, setReason] = useState("");
	const name = (id?: string) => (id === undefined ? "" : nameOf(members.data?.find((m) => m.user_id === id), id));
	const refresh = () => void client.invalidateQueries({ queryKey: ["archive", tenant] });
	const failed = (error: Error) =>
		toast(error instanceof ApiError && error.code === "step_up_required" ? t("This needs a second factor from the last 15 minutes. Sign in again with it.") : error instanceof ApiError && error.code === "held" ? t("A legal hold covers this, so it can't be deleted.") : describe(error));
	const reasoned = () => {
		if (reason.trim() === "") {
			toast(t("Say why first."));
			return undefined;
		}
		return reason.trim();
	};

	const keep = useMutation({
		mutationFn: async (days: number | null) => {
			const why = reasoned() ?? "";
			if (why === "") return;
			const first = await setRetention(days, why);
			if (first.wouldDelete !== undefined) {
				const yes = await confirm({
					title: t("Delete old conversations?"),
					body: t("{n} conversations are older than this and will be deleted from the archive and every server.").replace("{n}", String(first.wouldDelete)),
					action: t("Delete"),
					danger: true,
				});
				if (yes) await setRetention(days, why, first.wouldDelete);
			}
		},
		onSuccess: refresh,
		onError: failed,
	});
	const hold = useMutation({ mutationFn: (who: string | undefined) => placeHold(who, reasoned() ?? ""), onSuccess: refresh, onError: failed });
	const lift = useMutation({ mutationFn: (id: string) => liftHold(id, reasoned() ?? ""), onSuccess: refresh, onError: failed });
	const erase = useMutation({ mutationFn: (who: string) => deleteMember(who, reasoned() ?? ""), onSuccess: refresh, onError: failed });
	const exporting = useMutation({ mutationFn: (who: string | undefined) => downloadExport(who, reasoned() ?? ""), onError: failed });

	const days = retention.data?.days ?? null;
	return (
		<>
			<section className="card" data-testid="data-retention">
				<h2>{t("Keep conversations")}</h2>
				<Setting title={t("Reason for changes here")} hint={t("Each change, export and deletion is recorded with it.")}>
					<input aria-label={t("Reason")} value={reason} onChange={(event) => setReason(event.target.value)} placeholder={t("Why")} />
				</Setting>
				<Setting title={t("Keep conversations")} hint={t("After their last message. Older ones are deleted from the archive and every server.")}>
					<select
						aria-label={t("Keep conversations")}
						value={days === null ? "" : String(days)}
						disabled={keep.isPending || reason.trim() === ""}
						onChange={(event) => keep.mutate(event.target.value === "" ? null : Number(event.target.value))}
					>
						{KEEP_OPTIONS.map((option) => (
							<option key={String(option)} value={option === null ? "" : String(option)}>
								{option === null ? t("Always") : t("{n} days").replace("{n}", String(option))}
							</option>
						))}
					</select>
				</Setting>
			</section>
			<section className="card" data-testid="data-member">
				<h2>{t("A member's conversations")}</h2>
				<Setting title={t("Member")}>
					<select aria-label={t("Member")} value={member} onChange={(event) => setMember(event.target.value)}>
						<option value="">{t("Choose a member")}</option>
						{(members.data ?? []).map((m) => (
							<option key={m.user_id} value={m.user_id}>
								{nameOf(m, m.user_id)}
							</option>
						))}
					</select>
				</Setting>
				<div className="actions">
					<button type="button" className="button" disabled={member === ""} onClick={() => exporting.mutate(member)}>
						{t("Export")}
					</button>
					<button type="button" className="button" disabled={member === ""} onClick={() => hold.mutate(member)}>
						{t("Place a legal hold")}
					</button>
					<button
						type="button"
						className="button danger"
						disabled={member === ""}
						onClick={async () => {
							if (await confirm({ title: t("Delete this member's conversations?"), body: t("They're deleted from the archive and every server. This can't be undone."), action: t("Delete"), danger: true })) erase.mutate(member);
						}}
					>
						{t("Delete conversations")}
					</button>
				</div>
			</section>
			<section className="card" data-testid="data-tenant">
				<h2>{t("Whole tenant")}</h2>
				<div className="actions">
					<button type="button" className="button" onClick={() => exporting.mutate(undefined)}>
						{t("Export every conversation")}
					</button>
					<button type="button" className="button" onClick={() => hold.mutate(undefined)}>
						{t("Hold every conversation")}
					</button>
				</div>
			</section>
			<section className="card" data-testid="data-holds">
				<h2>{t("Legal holds")}</h2>
				{(holds.data ?? []).length === 0 ? (
					<p className="muted">{t("No holds.")}</p>
				) : (
					<ul className="plain">
						{holds.data?.map((h) => (
							<li key={h.id}>
								{h.scope === "tenant" ? t("Every conversation") : name(h.owner)} · {h.reason}{" "}
								<button type="button" className="link" onClick={() => lift.mutate(h.id)}>
									{t("Lift")}
								</button>
							</li>
						))}
					</ul>
				)}
			</section>
			<section className="card" data-testid="data-deletions">
				<h2>{t("Deletions")}</h2>
				{(deletions.data ?? []).length === 0 ? (
					<p className="muted">{t("No deletions.")}</p>
				) : (
					<ul className="plain">
						{deletions.data?.map((d) => (
							<li key={d.id}>
								{d.scope === "owner" ? name(d.owner) : d.scope === "tenant" ? t("Every conversation") : t("One conversation")} · {d.reason} ·{" "}
								{d.done_at ? <span className="pill">{t("Done")}</span> : <span className="pill accent">{t("Pending on {n} servers").replace("{n}", String(d.pending?.length ?? 0))}</span>}
							</li>
						))}
					</ul>
				)}
			</section>
		</>
	);
}
