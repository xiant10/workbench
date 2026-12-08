import { Brain } from "lucide-react";
import type { WorkbenchModule } from "../types.ts";
import { AgentMemory, AgentMemoryPage } from "./AgentMemory.tsx";
import { DraftNote } from "./DraftNote.tsx";
import { curates, OrgMemory } from "./OrgMemory.tsx";
import { PersonalMemory } from "./PersonalMemory.tsx";
import { HomeRows, ReviewPage } from "./Review.tsx";
import { SessionMemory } from "./SessionMemory.tsx";
import { TeamMemory } from "./TeamMemory.tsx";

/**
 * Memory, from `t10-memory`: a person's own in Settings, a work group's on its page, the org's in Administration, an
 * agent teammate's on its page, and suggestions waiting on Home. It has no menu entry: memory lives where it's about.
 */
export const memory: WorkbenchModule = {
	id: "memory",
	label: "Memory",
	apiVersion: 1,
	routes: [
		{ path: "memory/review", element: <ReviewPage /> },
		{ path: "memory/agents/:account", element: <AgentMemoryPage /> },
	],
	nav: [],
	eventLabel: (kind) => kind,
	HomeRows,
	PersonalSettings: PersonalMemory,
	// Curators who aren't tenant admins open this tab alone; tenant admins also get its settings and counts.
	admin: { id: "memory", label: "Org memory", icon: Brain, Settings: OrgMemory, allowed: curates },
	recordPanels: [
		{ on: "collab:work_group", key: "memory", label: "Memory", icon: Brain, Panel: TeamMemory },
		{ on: "auth:account", key: "memory", label: "Memory", icon: Brain, Panel: ({ id }) => <AgentMemory id={id} /> },
	],
	DraftNote,
	SessionTools: SessionMemory,
};
