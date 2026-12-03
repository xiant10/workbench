import { useQuery } from "@tanstack/react-query";
import { useI18n } from "../../lib/i18n.tsx";
import { listAutomations } from "./api.ts";

/** An automation's name, for a notification about it, from the list the Automations page keeps. */
export function RecordName({ type, id }: { type: string; id: string }) {
	const { t } = useI18n();
	const automations = useQuery({ queryKey: ["automations"], queryFn: listAutomations, enabled: type === "automation", staleTime: 60_000 });
	if (type !== "automation") return null;
	return <>{automations.data?.find((automation) => automation.id === id)?.name ?? t("An automation")}</>;
}
