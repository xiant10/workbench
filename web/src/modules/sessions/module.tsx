import { Database } from "lucide-react";
import type { WorkbenchModule } from "../types.ts";
import { DataAdmin } from "./DataAdmin.tsx";
import { Detached } from "./Detached.tsx";
import { ExportMine } from "./ExportMine.tsx";

/**
 * t10-sessions, the session archive: Administration's Data tab, export in Settings, and the page for a conversation
 * whose server was retired. It has no menu entry: conversations stay in the sidebar.
 */
export const sessions: WorkbenchModule = {
	id: "sessions",
	apiVersion: 1,
	routes: [],
	nav: [],
	eventLabel: (kind) => kind,
	admin: { label: "Data", icon: Database, id: "data", Settings: DataAdmin },
	PersonalSettings: ExportMine,
	DetachedSession: Detached,
};
