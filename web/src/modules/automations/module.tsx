import type { QueryClient } from "@tanstack/react-query";
import { AlarmClock } from "lucide-react";
import type { WorkbenchModule } from "../types.ts";
import { AutomationsPage } from "./AutomationsPage.tsx";
import { HomeRows } from "./HomeRows.tsx";
import { RecordName } from "./RecordName.tsx";

/** What a notification from an automation means to a reader. */
const EVENTS: Record<string, string> = {
	"automation.ready": "An automation's run is ready",
	"automation.failed": "An automation's run failed",
	"automation.failing": "An automation stopped after failing",
	"automation.revoked": "An automation stopped: your consent ended",
	"automation.skipped": "An automation skipped a run",
	"automation.waiting": "An agent teammate's task is waiting for its runner",
	"automation.approved": "A call your automation asked about was approved",
	"automation.refused": "A call your automation asked about was refused",
};

/** A person's scheduled runs, from `t10-automations`. */
export const automations: WorkbenchModule = {
	id: "automations",
	apiVersion: 1,
	routes: [{ path: "automations", element: <AutomationsPage /> }],
	nav: [{ key: "automations", label: "Automations", to: "automations", icon: AlarmClock, unread: true }],
	eventLabel: (kind) => EVENTS[kind] ?? kind,
	RecordName,
	onNotifications: (client: QueryClient) => {
		void client.invalidateQueries({ queryKey: ["automations"] });
		void client.invalidateQueries({ queryKey: ["automation"] });
	},
	HomeRows,
};
