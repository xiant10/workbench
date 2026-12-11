import { ApiError, announceSignedOut, request } from "../../lib/api.ts";

/** t10-sandbox, the conversations' workspaces, through the module proxy. */
export const root = "/api/modules/sandbox";

export type WorkspaceFile = { path: string; type: "file" | "dir" | "link"; size: number; modified: string; staged?: boolean };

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

/** An upload's answer: where the file is, whether it waits for the sandbox's next start, and a document's first text. */
export type UploadAnswer = { id: string; name: string; path: string; size: number; mimeType: string; staged: boolean; excerpt?: string };

/** Asked whenever a conversation's uploads change, so its Files panel reads again. */
const changed = new Set<(sessionId: string) => void>();
export function onUploadsChanged(listener: (sessionId: string) => void): () => void {
	changed.add(listener);
	return () => changed.delete(listener);
}
const announce = (sessionId: string) => {
	for (const listener of changed) listener(sessionId);
};

const simulatedQuery = (simulate: boolean) => (simulate ? "&simulated=true" : "");

/**
 * Puts a file into the person's own conversation's workspace, at `uploads/<name>`: a test chat's into its throwaway
 * one. XHR, for its progress. A refusal is an `ApiError` with t10-sandbox's code and message, such as `413 too_large`.
 */
export function upload(sessionId: string, file: File, simulate: boolean, onProgress?: (fraction: number) => void, signal?: AbortSignal): Promise<UploadAnswer> {
	return new Promise((resolve, reject) => {
		const xhr = new XMLHttpRequest();
		xhr.open("PUT", `${base(sessionId)}/uploads?name=${encodeURIComponent(file.name)}${simulatedQuery(simulate)}`);
		xhr.withCredentials = true;
		xhr.setRequestHeader("content-type", file.type || "application/octet-stream");
		xhr.upload.onprogress = (event) => {
			if (event.lengthComputable) onProgress?.(event.loaded / event.total);
		};
		xhr.onerror = () => reject(new ApiError(0, "network", "the file couldn't be sent"));
		xhr.onabort = () => reject(new DOMException("aborted", "AbortError"));
		xhr.onload = () => {
			let body: { error?: string; message?: string } & Partial<UploadAnswer> = {};
			try {
				body = JSON.parse(xhr.responseText || "{}");
			} catch {
				// A proxy's page, not t10-sandbox's answer.
			}
			if (xhr.status === 401) announceSignedOut();
			if (xhr.status !== 201) {
				reject(new ApiError(xhr.status, typeof body.error === "string" ? body.error : "http_error", body.message ?? xhr.statusText));
				return;
			}
			announce(sessionId);
			resolve(body as UploadAnswer);
		};
		signal?.addEventListener("abort", () => xhr.abort());
		xhr.send(file);
	});
}

/** Deletes an upload that won't be sent. */
export async function removeUpload(sessionId: string, id: string, simulate: boolean): Promise<void> {
	await request<void>(`${base(sessionId)}/uploads/${encodeURIComponent(id)}${simulate ? "?simulated=true" : ""}`, { method: "DELETE" });
	announce(sessionId);
}
