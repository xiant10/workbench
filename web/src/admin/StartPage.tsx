import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useI18n } from "../lib/i18n.tsx";
import { Setting } from "../lib/ui.tsx";
import { useWorkspace } from "../shell/workspace.ts";
import { getTenant, setStartApp, type StartApp } from "./api.ts";
import { useFailure } from "./members.ts";

/**
 * Where this tenant's members start after signing in, when they open no particular page. The auth service decides it:
 * a person's own choice wins, and an app someone can't use is skipped for them. Shown only when there's an app to pick.
 */
export function StartPage() {
	const { t, language } = useI18n();
	const { tenant } = useWorkspace();
	const failed = useFailure();
	const client = useQueryClient();
	const info = useQuery({ queryKey: ["org", tenant, "tenant"], queryFn: () => getTenant(tenant) });
	const save = useMutation({
		mutationFn: (app: string) => setStartApp(tenant, app),
		onSuccess: (saved) => client.setQueryData(["org", tenant, "tenant"], saved),
		onError: failed,
	});
	const apps = info.data?.start_apps ?? [];
	if (apps.length === 0) return null;
	const label = (app: StartApp) => (language === "zh" ? app.label_zh : app.label);
	const nameOf = (id: string) => (id === "workbench" ? t("Workbench") : label(apps.find((app) => app.id === id) ?? { id, label: id, label_zh: id }));
	const current = info.data?.start_app ?? "";
	const deploymentDefault = nameOf(info.data?.default_app ?? "workbench");
	const gone = current !== "" && current !== "workbench" && !apps.some((app) => app.id === current);
	return (
		<div className="card start-page">
			<Setting title={t("Start page")} hint={t("Where members land after signing in when they didn't open a page. People who chose their own start keep it, and anyone who can't use the app starts in the next place.")}>
				<select aria-label={t("Start page")} value={current} disabled={save.isPending} onChange={(event) => save.mutate(event.target.value)}>
					<option value="">{t("Deployment default ({name})", { name: deploymentDefault })}</option>
					<option value="workbench">{t("Workbench")}</option>
					{apps.map((app) => (
						<option key={app.id} value={app.id}>
							{label(app)}
						</option>
					))}
					{gone && <option value={current}>{t("{name} (no longer available)", { name: current })}</option>}
				</select>
			</Setting>
		</div>
	);
}
