import { announceSignedOut, ApiError, postJSON, request } from "../lib/api.ts";

/**
 * The auth service's tenant routes, through `/api/org/<tenant>/`. The auth service decides every call: that the
 * token's tenant is this one, and that its holder administers it.
 */

export type Role = "member" | "admin";
export type MemberStatus = "active" | "inactive";

/** An app a tenant can start its members in, with both labels because Workbench keeps its own language. */
export type StartApp = { id: string; label: string; label_zh: string };

/**
 * `start_app` is where members start after signing in unless they chose: `workbench`, an app's ID, or empty for the
 * deployment's `default_app`. `start_apps` are the deployment's apps.
 */
export type Tenant = { id: string; name: string; status: string; require_mfa: boolean; start_app?: string; default_app?: string; start_apps?: StartApp[] };

export type Member = {
	user_id: string;
	/** The sign-in name. */
	name: string;
	/** The person's own name, which can be empty or the same as the sign-in name. */
	display_name?: string;
	role: Role;
	status: MemberStatus;
	/** The account's own status, which a platform admin sets for every tenant at once. */
	user_status: string;
	/** The manager as an admin set them, who may have left since. Saving it back keeps the link. */
	manager_user_id?: string;
	manager_name?: string;
	manager_display_name?: string;
	org_unit_id?: string;
	org_unit_name?: string;
	/** `agent` for an agent teammate's account, which has no sign-in and manages nobody. */
	kind?: "person" | "agent";
};

export type UnitKind = "department" | "team";
/** `members` counts the unit's own active members. The lead is as an admin set them, who may have left since. */
export type Unit = { id: string; parent_id?: string; name: string; kind: UnitKind; lead_user_id?: string; members?: number };
export type Placement = { user_id: string; manager_user_id: string; org_unit_id: string };

export type Grant = { id: string; parent_id?: string; runtime_id: string; user_id: string; who: string; actions: string[]; created_at: string; expires_at: string; running: boolean };

export type AuditRecord = { at: string; actor: string; action: string; target: string; outcome: string };

const base = (tenant: string, rest = "") => `/api/org/${encodeURIComponent(tenant)}${rest === "" ? "" : `/${rest}`}`;

function send<T>(method: string, path: string, body?: unknown): Promise<T> {
	return request<T>(path, { method, headers: { "content-type": "application/json" }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
}

export const getTenant = (tenant: string) => request<Tenant>(base(tenant));
export const setRequireMFA = (tenant: string, required: boolean) => send<Tenant>("PATCH", base(tenant), { require_mfa: required });
export const setStartApp = (tenant: string, app: string) => send<Tenant>("PATCH", base(tenant), { start_app: app });

export const listMembers = (tenant: string) => request<{ members: Member[] }>(base(tenant, "members")).then((body) => body.members);
export const updateMember = (tenant: string, user: string, change: { role?: Role; status?: MemberStatus }) => send<unknown>("PATCH", base(tenant, `members/${encodeURIComponent(user)}`), change);
export const setPlacement = (tenant: string, user: string, placement: { manager_user_id: string; org_unit_id: string }) =>
	send<unknown>("PUT", base(tenant, `members/${encodeURIComponent(user)}/placement`), placement);
/** Places several members in one change: all of them, or none if one is refused. */
export const setPlacements = (tenant: string, placements: Placement[]) => send<void>("PUT", base(tenant, "placements"), { placements });
export const resetLink = (tenant: string, user: string) => postJSON<{ reset_url: string }>(base(tenant, `members/${encodeURIComponent(user)}/reset-link`), {}).then((body) => body.reset_url);
export const invite = (tenant: string, role: Role) => postJSON<{ invite_url: string; join_url: string }>(base(tenant, "invitations"), { role });

export const listUnits = (tenant: string) => request<{ units: Unit[] }>(base(tenant, "units")).then((body) => body.units);
export const createUnit = (tenant: string, unit: Omit<Unit, "id">) => postJSON<Unit>(base(tenant, "units"), unit);
export const updateUnit = (tenant: string, unit: Unit) => send<Unit>("PUT", base(tenant, `units/${encodeURIComponent(unit.id)}`), { name: unit.name, kind: unit.kind, parent_id: unit.parent_id ?? "", lead_user_id: unit.lead_user_id ?? "" });
/** With moveUp, the unit's members and child units go to its parent first. */
export const deleteUnit = (tenant: string, id: string, moveUp = false) => send<void>("DELETE", base(tenant, `units/${encodeURIComponent(id)}${moveUp ? "?move=up" : ""}`));

export const listGrants = (tenant: string) => request<{ grants: Grant[] }>(base(tenant, "grants")).then((body) => body.grants);
export const revokeGrant = (tenant: string, id: string) => postJSON<unknown>(base(tenant, `grants/${encodeURIComponent(id)}/revoke`), {});

export const listAudit = (tenant: string) => request<{ records: AuditRecord[] }>(base(tenant, "audit")).then((body) => body.records);

/** Business roles: sets of permissions that deployed modules declare. A role's name grants nothing. */
export type Lifecycle = "active" | "deprecated" | "retired";
export type Permission = { key: string; description: string; lifecycle: Lifecycle };
export type RoleTemplate = { id: string; name: string; description: string; permissions: string[] };
export type CatalogModule = { id: string; prefix: string; version: number; permissions: Permission[]; templates: RoleTemplate[] };
/** A permission this tenant's roles hold that grants nothing here: its module isn't deployed, or it was retired. */
export type UnavailablePermission = { key: string; module: string; description: string; reason: "module_not_deployed" | "retired" };
export type Catalog = { modules: CatalogModule[]; unavailable: UnavailablePermission[] };

export type BusinessRole = {
	id: string;
	name: string;
	description: string;
	enabled: boolean;
	revision: number;
	permissions: string[];
	unavailable: string[];
	/** Enabled, with at least one permission that grants something here. */
	active: boolean;
	template?: { module: string; id: string; version: number; latest_version?: number };
	assignments: number;
};

export type RoleAssignment = { id: string; user_id: string; role_id: string; role_name: string; status: "active" | "revoked"; revision: number; created_at: string };

export const getCatalog = (tenant: string) => request<Catalog>(base(tenant, "permission-catalog"));
export const listRoles = (tenant: string) => request<{ roles: BusinessRole[] }>(base(tenant, "roles")).then((body) => body.roles);
export const createRole = (tenant: string, role: { name?: string; description?: string; permissions?: string[]; template?: { module: string; id: string } }) => postJSON<BusinessRole>(base(tenant, "roles"), role);
export const updateRole = (tenant: string, id: string, change: { revision: number; name?: string; description?: string; enabled?: boolean; permissions?: string[] }) =>
	send<BusinessRole>("PATCH", base(tenant, `roles/${encodeURIComponent(id)}`), change);
export const listAssignments = (tenant: string, user: string) =>
	request<{ assignments: RoleAssignment[] }>(base(tenant, `members/${encodeURIComponent(user)}/role-assignments`)).then((body) => body.assignments);
export const assignRole = (tenant: string, user: string, role: string) => postJSON<RoleAssignment>(base(tenant, `members/${encodeURIComponent(user)}/role-assignments`), { role_id: role });
export const revokeAssignment = (tenant: string, user: string, assignment: RoleAssignment) =>
	send<void>("DELETE", base(tenant, `members/${encodeURIComponent(user)}/role-assignments/${encodeURIComponent(assignment.id)}?revision=${assignment.revision}`));

/** The auth service's own reasons, in English like every string here. Anything else falls back to the usual text. */
const REASONS: Record<string, string> = {
	last_admin: "A tenant needs at least one active admin. Make someone else an admin first.",
	cycle: "That would put someone, or a unit, under itself.",
	unit_in_use: "Move this unit's members and child units out first.",
	conflict: "That already exists.",
	invalid_request: "That value isn't valid.",
	mfa_needed: "Sign in with an authenticator before requiring one, or you'd lock yourself out.",
	forbidden: "Only a platform admin can do that for an admin, or for someone in another tenant.",
	stale_revision: "Someone else changed it since you opened it. Close it and open it again.",
	role_disabled: "Turn the role on before giving it to anyone.",
	unknown_permission: "That permission can't be added here: its module isn't deployed, or it's no longer offered.",
};

/** What went wrong, in words a tenant admin can act on. */
export function reason(error: Error): string | undefined {
	return error instanceof ApiError ? REASONS[error.code] : undefined;
}

/** Units in tree order, each with its depth, for lists and pickers. */
export function unitTree(units: Unit[]): { unit: Unit; depth: number }[] {
	const out: { unit: Unit; depth: number }[] = [];
	const ids = new Set(units.map((unit) => unit.id));
	const visit = (parent: string | undefined, depth: number) => {
		for (const unit of units.filter((candidate) => (candidate.parent_id !== undefined && ids.has(candidate.parent_id) ? candidate.parent_id : undefined) === parent).sort((a, b) => a.name.localeCompare(b.name))) {
			out.push({ unit, depth });
			visit(unit.id, depth + 1);
		}
	};
	visit(undefined, 0);
	return out;
}

/**
 * Partner sign-in: apps the tenant trusts to hand their signed-in people over. auth-server describes each adapter's
 * settings, so a new adapter needs no change here. With partner sign-in off, auth-server answers 404, which reads as off.
 */
export type AdapterSetting = { name: string; type: string; required: boolean; secret: boolean; options?: string[]; default?: string; labels: Record<string, string> };
export type ClaimField = { path?: string; lowercase?: boolean; trim?: boolean };
export type ClaimMap = { subject?: ClaimField; email?: ClaimField; name?: ClaimField; phone?: ClaimField; amr?: ClaimField; fixed_amr?: string[] };
export type Adapter = { kind: string; labels: Record<string, string>; settings: AdapterSetting[]; default_claims: ClaimMap; browser_proof: "start" | "post" | "get_or_post" };
export type NewUsers = "create" | "linked_only";
export type Partner = {
	id: string;
	name: string;
	adapter: string;
	settings: Record<string, string>;
	/** Which secret settings are set, and when. Their values are never answered. */
	secrets: Record<string, { set: boolean; set_at?: string }>;
	claim_map: ClaimMap;
	new_users: NewUsers;
	allow: { email_domains?: string[]; claims?: Record<string, string> };
	vouches_mfa: boolean;
	status: "active" | "disabled";
	launch_url: string;
	callback_url: string;
	created_at: string;
};
export type PartnerInput = {
	name?: string;
	adapter?: string;
	settings?: Record<string, string>;
	secrets?: Record<string, string>;
	claim_map?: ClaimMap;
	new_users?: NewUsers;
	allow?: Partner["allow"];
	vouches_mfa?: boolean;
	status?: Partner["status"];
};
export type PartnerLink = { id: string; subject: string; user_id: string; created_at: string };
export type PartnerCheck = { ok: true; found: Record<string, unknown> } | { ok: false; setting?: string; problem: string };

/** A refused partner change, naming the field it was about, such as `settings.issuer`, when the auth service said. */
export class PartnerError extends ApiError {
	readonly setting: string | undefined;
	constructor(status: number, code: string, message: string, setting?: string) {
		super(status, code, message);
		this.setting = setting;
	}
}

async function partnerCall<T>(method: string, path: string, body?: unknown): Promise<T> {
	const response = await fetch(path, {
		method,
		credentials: "same-origin",
		...(body === undefined ? {} : { headers: { "content-type": "application/json" }, body: JSON.stringify(body) }),
	});
	if (response.ok) return (response.status === 204 ? undefined : await response.json()) as T;
	if (response.status === 401) announceSignedOut();
	const answer = (await response.json().catch(() => ({}))) as { error?: string; error_description?: string; setting?: string };
	throw new PartnerError(response.status, answer.error ?? "http_error", answer.error_description ?? response.statusText, answer.setting);
}

/** The adapters offered, or undefined when partner sign-in is off here. */
export async function listAdapters(tenant: string): Promise<Adapter[] | undefined> {
	try {
		return (await request<{ adapters: Adapter[] }>(base(tenant, "partner-adapters"))).adapters;
	} catch (error) {
		if (error instanceof ApiError && error.status === 404) return undefined;
		throw error;
	}
}
export const listPartners = (tenant: string) => request<{ partners: Partner[] }>(base(tenant, "partners")).then((body) => body.partners);
export const checkPartner = (tenant: string, id: string) => partnerCall<PartnerCheck>("POST", base(tenant, `partners/${encodeURIComponent(id)}/check`));
export const listPartnerLinks = (tenant: string, id: string) => request<{ links: PartnerLink[] }>(base(tenant, `partners/${encodeURIComponent(id)}/links`)).then((body) => body.links);

/** A partner change waiting for a fresh second factor: kept in this tab while the browser signs in again, then sent once. */
export type PendingPartnerChange = { tenant: string; method: "POST" | "PATCH" | "DELETE"; path: string; body?: unknown };
const PENDING = "wb:partner-change";

export function stepUpFor(change: PendingPartnerChange, back: string): void {
	sessionStorage.setItem(PENDING, JSON.stringify(change));
	window.location.assign(`/auth/login?stepup=1&next=${encodeURIComponent(back)}`);
}

/** The change a step-up came back for, taken so it's sent at most once. */
export function takePendingChange(tenant: string): PendingPartnerChange | undefined {
	const raw = sessionStorage.getItem(PENDING);
	if (raw === null) return undefined;
	sessionStorage.removeItem(PENDING);
	try {
		const change = JSON.parse(raw) as PendingPartnerChange;
		return change.tenant === tenant ? change : undefined;
	} catch {
		return undefined;
	}
}

/** Sends a partner change. One answered `mfa_needed` goes to stepUpFor, and is sent again from there. */
export const sendPartnerChange = <T = unknown>(change: PendingPartnerChange) => partnerCall<T>(change.method, change.path, change.body);

/** The request a partner change makes, so a step-up can send it again. */
export function partnerChange(tenant: string, kind: "create" | "update" | "link" | "unlink", args: { id?: string; input?: PartnerInput; subject?: string; user?: string }): PendingPartnerChange {
	const one = `partners/${encodeURIComponent(args.id ?? "")}`;
	switch (kind) {
		case "create":
			return { tenant, method: "POST", path: base(tenant, "partners"), body: args.input };
		case "update":
			return { tenant, method: "PATCH", path: base(tenant, one), body: args.input };
		case "link":
			return { tenant, method: "POST", path: base(tenant, `${one}/links`), body: { subject: args.subject, user_id: args.user } };
		case "unlink":
			return { tenant, method: "DELETE", path: base(tenant, `${one}/links/${encodeURIComponent(args.subject ?? "")}`) };
	}
}
