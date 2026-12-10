import type { WorkbenchModule } from "../types.ts";
import { SessionFiles } from "./Files.tsx";

/**
 * Workspaces, from `t10-sandbox`: a conversation's 文件 (Files) in its header, once its agent has used the workspace.
 * It has no menu entry and no settings here: whether an agent may reach the internet from its workspace is part of the
 * agent's customization, in the agents module.
 */
export const sandbox: WorkbenchModule = {
	id: "sandbox",
	label: "Files",
	apiVersion: 1,
	routes: [],
	nav: [],
	eventLabel: (kind) => kind,
	SessionTools: SessionFiles,
};
