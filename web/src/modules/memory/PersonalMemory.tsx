import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Download, Trash2 } from "lucide-react";
import { useMemo } from "react";
import { useI18n } from "../../lib/i18n.tsx";
import { Setting, Skeleton, useFeedback } from "../../lib/ui.tsx";
import { useSessions } from "../../shell/workspace.ts";
import { deleteAllMine, exportMine, getMySettings, listMemory, type PersonSettings, putMySettings } from "./api.ts";
import { sourceSession } from "./logic.ts";
import { RecordForm, RecordRow, useMemoryChange } from "./Records.tsx";

/**
 * Settings → 记忆: the person's own memory, its switches, export and Delete all. Shows nothing while memory doesn't
 * answer, so the rest of Settings works without it.
 */
export function PersonalMemory() {
	const { t, describe } = useI18n();
	const { toast, confirm } = useFeedback();
	const client = useQueryClient();
	const { refresh, failed } = useMemoryChange();
	const settings = useQuery({ queryKey: ["memory", "my-settings"], queryFn: getMySettings, retry: false });
	const records = useQuery({ queryKey: ["memory", "list", "person"], queryFn: () => listMemory({ scope: "person" }, ["active"]), retry: false, enabled: settings.isSuccess });
	const open = useSessions();
	const archived = useSessions(true);
	const listed = useMemo(() => new Set([...(open.data ?? []), ...(archived.data ?? [])].map((session) => session.sessionId)), [open.data, archived.data]);
	const change = useMutation({
		mutationFn: putMySettings,
		onMutate: (next) => {
			const before = client.getQueryData<PersonSettings>(["memory", "my-settings"]);
			if (before) client.setQueryData(["memory", "my-settings"], { ...before, ...next });
			return before;
		},
		onError: (error: Error, _, before) => {
			client.setQueryData(["memory", "my-settings"], before);
			toast(describe(error));
		},
		onSuccess: (saved) => client.setQueryData(["memory", "my-settings"], saved),
	});
	const download = useMutation({
		mutationFn: exportMine,
		onSuccess: (body) => {
			const url = URL.createObjectURL(new Blob([JSON.stringify(body, null, 2)], { type: "application/json" }));
			const link = document.createElement("a");
			link.href = url;
			link.download = "memory.json";
			link.click();
			URL.revokeObjectURL(url);
		},
		onError: failed,
	});
	const wipe = useMutation({
		mutationFn: deleteAllMine,
		onSuccess: () => {
			refresh();
			toast(t("Your memory is deleted"));
		},
		onError: failed,
	});
	if (settings.isError) return null;
	const askDeleteAll = async () => {
		if (await confirm({ title: t("Delete all your memory?"), body: t("Everything your assistant remembers about you is forgotten, and your open suggestions are withdrawn. Your conversations are kept."), action: t("Delete all"), danger: true })) wipe.mutate();
	};
	const mine = settings.data;
	return (
		<section className="card" data-testid="settings-memory" aria-labelledby="settings-memory-title">
			<h2 id="settings-memory-title">{t("Memory")}</h2>
			<p className="quiet">{t("What your assistant remembers about you, in every conversation. Pinned memory reaches each one; the rest is found when it's needed.")}</p>
			<Setting title={t("Use my memory")} hint={t("Your assistant reads your memory in your conversations.")}>
				<label className="switch">
					<span className="sr-only">{t("Use my memory")}</span>
					<input type="checkbox" role="switch" data-testid="memory-use" checked={mine?.use_memory ?? false} disabled={mine === undefined} onChange={(event) => change.mutate({ use_memory: event.target.checked })} />
					<span aria-hidden="true" />
				</label>
			</Setting>
			<Setting title={t("Save new memories")} hint={t("Your assistant may add to your memory, with your confirmation.")}>
				<label className="switch">
					<span className="sr-only">{t("Save new memories")}</span>
					<input type="checkbox" role="switch" data-testid="memory-save" checked={mine?.save_memory ?? false} disabled={mine === undefined} onChange={(event) => change.mutate({ save_memory: event.target.checked })} />
					<span aria-hidden="true" />
				</label>
			</Setting>
			<RecordForm add={{ scope: "person" }} defaultKind="preference" />
			{records.isPending && settings.isSuccess && <Skeleton rows={2} />}
			{records.isError && <p className="inline-error" role="alert">{describe(records.error)}</p>}
			{records.data !== undefined && (
				<ul className="rows memory-list" aria-label={t("My memory")} data-empty={t("Nothing remembered yet.")}>
					{records.data.map((record) => {
						const source = sourceSession(record, listed);
						return <RecordRow key={record.id} record={record} actions={{ edit: true, verbs: ["forget"] }} {...(source === undefined ? {} : { source })} />;
					})}
				</ul>
			)}
			<div className="row-actions memory-footer">
				<button type="button" className="ghost small" disabled={download.isPending} onClick={() => download.mutate()}>
					<Download size={14} aria-hidden="true" />
					{t("Export")}
				</button>
				<button type="button" className="ghost small danger" disabled={wipe.isPending} onClick={() => void askDeleteAll()}>
					<Trash2 size={14} aria-hidden="true" />
					{t("Delete all")}
				</button>
			</div>
		</section>
	);
}
