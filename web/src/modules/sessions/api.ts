import { ApiError, request } from "../../lib/api.ts";

/** t10-sessions, the session archive, through the module proxy. */
export const root = "/api/modules/sessions";

/** A message as the archive keeps it: what was said, never how the engine worked. */
export type ArchivedMessage = { id: string; role: "user" | "assistant"; text: string; tools?: { name: string; server: string; result?: string }[] };

export type ArchivedSession = { session: string; agent: string; title: string; detached: boolean; continued_by?: string; last_active_at: string };

export type Retention = { days: number | null; set_by?: string; set_at?: string };
export type Hold = { id: string; scope: "owner" | "tenant"; owner?: string; reason: string; placed_by: string; placed_at: string };
export type Deletion = { id: string; scope: "session" | "owner" | "tenant"; owner?: string; session?: string; reason: string; requested_by: string; requested_at: string; done_at?: string; pending?: string[] };

const json = (method: string, body: unknown): RequestInit => ({ method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

export const archivedSession = (id: string) => request<ArchivedSession>(`${root}/me/sessions/${encodeURIComponent(id)}`);
export const archivedMessages = (id: string) => request<{ messages: ArchivedMessage[] }>(`${root}/me/sessions/${encodeURIComponent(id)}/messages`).then((body) => body.messages);
export const myExportHref = `${root}/me/export`;

export const getRetention = () => request<Retention>(`${root}/admin/retention`);
/**
 * Sets retention. A change that deletes sessions now is refused until `confirm` is how many: then this answers
 * `{ wouldDelete }` instead of the retention, for the admin to confirm.
 */
export async function setRetention(days: number | null, reason: string, confirm?: number): Promise<{ retention?: Retention; wouldDelete?: number }> {
	const response = await fetch(`${root}/admin/retention`, { credentials: "same-origin", ...json("PUT", { days, reason, ...(confirm === undefined ? {} : { confirm }) }) });
	const body = (await response.json().catch(() => ({}))) as Retention & { error?: string; message?: string; would_delete?: number };
	if (response.status === 409 && body.error === "confirm_required") return { wouldDelete: body.would_delete ?? 0 };
	if (!response.ok) throw new ApiError(response.status, body.error ?? "http_error", body.message ?? response.statusText);
	return { retention: body };
}
export const listHolds = () => request<{ holds: Hold[] }>(`${root}/admin/holds`).then((body) => body.holds);
export const placeHold = (member: string | undefined, reason: string) =>
	request<Hold>(`${root}/admin/holds`, json("POST", member === undefined ? { scope: "tenant", reason } : { scope: "owner", member, reason }));
export const liftHold = (id: string, reason: string) => request<unknown>(`${root}/admin/holds/${encodeURIComponent(id)}/lift`, json("POST", { reason }));
export const listDeletions = () => request<{ deletions: Deletion[] }>(`${root}/admin/deletions`).then((body) => body.deletions);
export const deleteMember = (member: string, reason: string) => request<Deletion>(`${root}/admin/deletions`, json("POST", { member, reason }));

/** An admin export: JSON lines, downloaded as a file. */
export async function downloadExport(member: string | undefined, reason: string): Promise<void> {
	const response = await fetch(`${root}/admin/export`, { credentials: "same-origin", ...json("POST", { reason, ...(member === undefined ? {} : { member }) }) });
	if (!response.ok) {
		const body = (await response.json().catch(() => ({}))) as { error?: string; message?: string };
		throw new ApiError(response.status, body.error ?? "http_error", body.message ?? response.statusText);
	}
	const name = /filename="([^"]+)"/.exec(response.headers.get("content-disposition") ?? "")?.[1] ?? "conversations.jsonl";
	const url = URL.createObjectURL(await response.blob());
	const link = Object.assign(document.createElement("a"), { href: url, download: name });
	link.click();
	URL.revokeObjectURL(url);
}
