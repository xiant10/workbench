import type { QueryClient } from "@tanstack/react-query";
import { CheckSquare, Inbox, ShieldCheck, UsersRound } from "lucide-react";
import { Navigate, useLocation } from "react-router-dom";
import type { WorkbenchModule } from "../types.ts";
import { AdminPage } from "./AdminPage.tsx";
import { itemsPage } from "./api.ts";
import { eventLabel } from "./events.ts";
import { HomeRows, WaitingRows } from "./HomeRows.tsx";
import { WorkGroupPage, WorkGroupsPage } from "./WorkGroupsPage.tsx";
import { ManagerVisibility } from "./ManagerVisibility.tsx";
import { SendDialog } from "./SendDialog.tsx";
import { SessionTaskChip } from "./TaskChip.tsx";
import { TaskPage } from "./TaskPage.tsx";
import { TasksPage } from "./TasksPage.tsx";
import { WorkflowEditPage } from "./WorkflowEditor.tsx";
import { usePeople } from "./usePeople.ts";
import { RecordName } from "./RecordName.tsx";

/** A person's name from collab's directory, for the shell's drafts. */
function PersonName({ id }: { id: string }) {
	return <>{usePeople().name(id)}</>;
}

/** A link from before work groups were named so, under /lists or /teams: the same page under /work-groups, with its query kept. */
function OldLink() {
	const location = useLocation();
	return <Navigate replace to={`${location.pathname.replace(/\/(lists|teams)(?=\/|$)/, "/work-groups")}${location.search}`} />;
}

/** People's work, from `t10-collab`. */
export const collab: WorkbenchModule = {
	id: "collab",
	apiVersion: 1,
	routes: [
		{ path: "tasks", element: <TasksPage /> },
		{ path: "tasks/:id", element: <TaskPage /> },
		{ path: "work-groups", element: <WorkGroupsPage /> },
		{ path: "work-groups/:id", element: <WorkGroupPage /> },
		{ path: "work-groups/:id/workflow", element: <WorkflowEditPage /> },
		// Work groups were shared lists, then teams: their old links still open them.
		{ path: "lists", element: <OldLink /> },
		{ path: "lists/:id", element: <OldLink /> },
		{ path: "teams", element: <OldLink /> },
		{ path: "teams/:id", element: <OldLink /> },
		{ path: "task-admin", element: <AdminPage /> },
	],
	nav: [
		{ key: "tasks", label: "Tasks", to: "tasks", icon: CheckSquare, unread: true },
		{ key: "work-groups", label: "Work groups", to: "work-groups", icon: UsersRound },
		{ key: "task-admin", label: "Task admin", to: "task-admin", icon: ShieldCheck, moduleAdmin: true },
	],
	eventLabel,
	records: { work_item: "tasks/:id", work_group: "work-groups/:id" },
	RecordName,
	onNotifications: (client: QueryClient) => void client.invalidateQueries({ queryKey: ["offers"] }),
	HomeRows,
	WaitingRows,
	PersonName,
	// Who a manager sees follows the org tree, so it sits beside it.
	admin: { joins: "organization", Settings: ManagerVisibility },
	resultAction: { label: "Send as task", icon: Inbox, Dialog: SendDialog },
	SessionChip: SessionTaskChip,
	// Task titles this person can see, through collab's own text filter, open ones first.
	search: async (query) =>
		(await itemsPage(`q=${encodeURIComponent(query)}`, "")).items
			.toSorted((a, b) => Number(a.status === "done" || a.status === "cancelled") - Number(b.status === "done" || b.status === "cancelled"))
			.slice(0, 6)
			.map((item) => ({ key: item.id, label: item.title, to: `tasks/${item.id}` })),
};
