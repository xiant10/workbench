import { useI18n } from "../../lib/i18n.tsx";
import { Setting } from "../../lib/ui.tsx";
import { myExportHref } from "./api.ts";

/** Settings → your conversations: a download of every one of them, from the archive. */
export function ExportMine() {
	const { t } = useI18n();
	return (
		<section className="card" data-testid="settings-export">
			<h2>{t("Your conversations")}</h2>
			<Setting title={t("Export my conversations")} hint={t("Everything you and your assistants said, as a file of JSON lines.")}>
				<a className="button" href={myExportHref} download="conversations.jsonl">
					{t("Download")}
				</a>
			</Setting>
		</section>
	);
}
