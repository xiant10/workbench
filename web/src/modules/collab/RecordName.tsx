import { useQuery } from "@tanstack/react-query";
import { useI18n } from "../../lib/i18n.tsx";
import { getItem, getWorkGroup } from "./api.ts";

/** A task's title or a work group's name, for a notification about it, from the same cache their pages use. */
export function RecordName({ type, id }: { type: string; id: string }) {
	const { t } = useI18n();
	const task = useQuery({ queryKey: ["item", id], queryFn: () => getItem(id), enabled: type === "work_item", retry: false, staleTime: 60_000 });
	const group = useQuery({ queryKey: ["work-group", id], queryFn: () => getWorkGroup(id), enabled: type === "work_group", retry: false, staleTime: 60_000 });
	if (type === "work_item") return <>{task.data?.title ?? t("A task")}</>;
	if (type === "work_group") return <>{group.data?.name ?? t("A work group")}</>;
	return null;
}
