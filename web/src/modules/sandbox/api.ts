import { ApiError, request } from "../../lib/api.ts";

/** t10-sandbox, the conversations' workspaces, through the module proxy. */
export const root = "/api/modules/sandbox";

export type WorkspaceFile = { path: string; type: "file" | "dir" | "link"; size: number; modified: string };

const base = (sessionId: string) => `${root}/me/workspaces/${encodeURIComponent(sessionId)}`;

/** The conversation's workspace files, or undefined when it has none. */
export async function workspaceFiles(sessionId: string): Promise<WorkspaceFile[] | undefined> {
	try {
		return (await request<{ files: WorkspaceFile[] }>(`${base(sessionId)}/files`)).files;
	} catch (error) {
		if (error instanceof ApiError && error.status === 404) return undefined;
		throw error;
	}
}

/** Where a file downloads from: t10-sandbox sends it as an attachment, never as a page. */
export const fileHref = (sessionId: string, path: string) => `${base(sessionId)}/file?path=${encodeURIComponent(path)}`;

/** A test chat of a draft runs in a throwaway workspace, which is never shown. */
export const simulated = (metadata: Record<string, unknown> | undefined) =>
	metadata?.simulate === true || metadata?.configDraft !== undefined || metadata?.skillDraft !== undefined;

/** A size in people's units. */
export function sizeOf(bytes: number): string {
	if (bytes < 1024) return `${bytes} B`;
	if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(bytes < 10 * 1024 ? 1 : 0)} KB`;
	return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}
