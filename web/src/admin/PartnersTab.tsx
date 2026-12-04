import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Handshake, Link2, Plus, Trash2 } from "lucide-react";
import { type FormEvent, useEffect, useRef, useState } from "react";
import { ApiError } from "../lib/api.ts";
import { useI18n } from "../lib/i18n.tsx";
import { CopyButton, Dialog, Empty, Skeleton, useFeedback } from "../lib/ui.tsx";
import { useWorkspace } from "../shell/workspace.ts";
import {
	type Adapter,
	type AdapterSetting,
	type ClaimField,
	type ClaimMap,
	checkPartner,
	listAdapters,
	listMembers,
	listPartnerLinks,
	listPartners,
	type NewUsers,
	type Partner,
	type PartnerCheck,
	PartnerError,
	type PartnerInput,
	type PendingPartnerChange,
	partnerChange,
	sendPartnerChange,
	stepUpFor,
	takePendingChange,
} from "./api.ts";
import { useFailure } from "./members.ts";
import { nameOf } from "./org.ts";

/** The adapters this deployment offers, or undefined while partner sign-in is off. Only an admin asks. */
export function useAdapters() {
	const { tenant, isAdmin } = useWorkspace();
	return useQuery({ queryKey: ["org", tenant, "partner-adapters"], queryFn: () => listAdapters(tenant), enabled: isAdmin, staleTime: 300_000 });
}

/** A label auth-server sent, in the reader's language. */
function useLabel() {
	const { language } = useI18n();
	return (labels: Record<string, string> | undefined, fallback: string) => labels?.[language === "zh" ? "zh" : "en"] ?? labels?.en ?? fallback;
}

const CLAIM_FIELDS = ["subject", "email", "name", "phone", "amr"] as const;
type ClaimName = (typeof CLAIM_FIELDS)[number];
const LABELS: Record<ClaimName, string> = { subject: "Subject claim", email: "Email claim", name: "Name claim", phone: "Phone claim", amr: "Second factor claim (amr)" };

/**
 * Sends a partner change. One that needs a fresh second factor asks for it, signs in again, and is sent again from
 * this page when the browser comes back.
 */
function usePartnerChange() {
	const { t } = useI18n();
	const { confirm } = useFeedback();
	return async <T,>(change: PendingPartnerChange): Promise<T | undefined> => {
		try {
			return await sendPartnerChange<T>(change);
		} catch (error) {
			if (error instanceof ApiError && error.code === "mfa_needed") {
				const ok = await confirm({
					title: t("Confirm it's you"),
					body: t("Partner sign-in changes need your authenticator code from the last 15 minutes. Sign in again with it, and this change is sent when you're back."),
					action: t("Continue"),
				});
				if (ok) stepUpFor(change, window.location.pathname + window.location.search);
				return undefined;
			}
			throw error;
		}
	};
}

/** Apps this tenant trusts to hand over people they've already signed in. */
export function Partners() {
	const { t } = useI18n();
	const { tenant } = useWorkspace();
	const { toast } = useFeedback();
	const failed = useFailure();
	const label = useLabel();
	const client = useQueryClient();
	const adapters = useAdapters();
	const partners = useQuery({ queryKey: ["org", tenant, "partners"], queryFn: () => listPartners(tenant) });
	const [editing, setEditing] = useState<Partner | "new">();
	const [linksOf, setLinksOf] = useState<Partner>();
	const [checks, setChecks] = useState<Record<string, PartnerCheck>>({});
	const refresh = () => void client.invalidateQueries({ queryKey: ["org", tenant, "partners"] });

	// A change that went to sign in again for a fresh factor is sent once, on the way back.
	const resumed = useRef(false);
	useEffect(() => {
		if (resumed.current) return;
		resumed.current = true;
		const pending = takePendingChange(tenant);
		if (pending === undefined) return;
		sendPartnerChange(pending)
			.then(() => {
				toast(t("Saved."));
				void client.invalidateQueries({ queryKey: ["org", tenant] });
			})
			.catch(failed);
	}, [tenant, toast, t, client, failed]);

	const check = useMutation({
		mutationFn: (partner: Partner) => checkPartner(tenant, partner.id).then((result) => ({ id: partner.id, result })),
		onSuccess: ({ id, result }) => setChecks((current) => ({ ...current, [id]: result })),
		onError: failed,
	});

	if (adapters.isPending || partners.isPending) return <Skeleton />;
	const kinds = adapters.data ?? [];
	const list = partners.data ?? [];
	const adapterOf = (partner: Partner) => kinds.find((adapter) => adapter.kind === partner.adapter);
	return (
		<section className="admin-section always">
			<p className="quiet">{t("A partner is another app that has already signed someone in. Once you trust it, it sends people here without a second password, into this tenant only.")}</p>
			<div className="add-row">
				<button type="button" className="primary" onClick={() => setEditing("new")}>
					<Plus size={15} aria-hidden="true" />
					{t("Add a partner")}
				</button>
			</div>
			{list.length === 0 && <Empty icon={Handshake} title={t("No partners yet.")} />}
			<ul className="rows">
				{list.map((partner) => {
					const adapter = adapterOf(partner);
					const result = checks[partner.id];
					return (
						<li key={partner.id} className="row partner-row">
							<div className="row-main">
								<span>
									{partner.name}
									{partner.status === "active" ? <span className="pill accent">{t("Enabled")}</span> : <span className="pill warn">{t("Disabled")}</span>}
									<span className="pill">{label(adapter?.labels, partner.adapter)}</span>
								</span>
								<span className="secret-link quiet">
									{t("Launch URL")} <code>{partner.launch_url}</code>
									<CopyButton text={partner.launch_url} label={t("Copy launch URL")} className="ghost small" />
								</span>
								{adapter?.browser_proof === "start" && (
									<span className="secret-link quiet">
										{t("Callback URL")} <code>{partner.callback_url}</code>
										<CopyButton text={partner.callback_url} label={t("Copy callback URL")} className="ghost small" />
									</span>
								)}
								{result !== undefined && <CheckResult result={result} adapter={adapter} />}
							</div>
							<div className="row-actions">
								<button type="button" className="ghost small" onClick={() => check.mutate(partner)} disabled={check.isPending}>
									{t("Check configuration")}
								</button>
								<button type="button" className="ghost small" onClick={() => setLinksOf(partner)}>
									<Link2 size={14} aria-hidden="true" />
									{t("Linked accounts")}
								</button>
								<button type="button" className="ghost small" onClick={() => setEditing(partner)}>
									{t("Edit")}
								</button>
							</div>
						</li>
					);
				})}
			</ul>
			{editing !== undefined && kinds.length > 0 && (
				<PartnerForm
					key={editing === "new" ? "new" : editing.id}
					partner={editing === "new" ? undefined : editing}
					adapters={kinds}
					onClose={() => setEditing(undefined)}
					onSaved={() => {
						refresh();
						setEditing(undefined);
					}}
				/>
			)}
			{linksOf !== undefined && <PartnerLinks partner={linksOf} onClose={() => setLinksOf(undefined)} />}
		</section>
	);
}

/** What a check found, or what it says to fix, under the setting's own label. */
function CheckResult({ result, adapter }: { result: PartnerCheck; adapter: Adapter | undefined }) {
	const { t } = useI18n();
	const label = useLabel();
	if (result.ok) {
		return (
			<div className="check-result" role="status">
				<strong>{t("Configuration works.")}</strong>
				<dl>
					{Object.entries(result.found).map(([key, value]) => (
						<div key={key}>
							<dt>{key}</dt>
							<dd>{Array.isArray(value) ? value.join(", ") : String(value)}</dd>
						</div>
					))}
				</dl>
			</div>
		);
	}
	const name = result.setting?.replace(/^(settings|secrets)\./, "");
	const setting = adapter?.settings.find((item) => item.name === name);
	return (
		<p className="inline-error" role="alert">
			{setting !== undefined ? `${label(setting.labels, setting.name)}: ` : ""}
			{result.problem}
		</p>
	);
}

function claimText(field: ClaimField | undefined): string {
	return field?.path ?? "";
}

/** A partner's form, drawn from its adapter's settings as auth-server describes them. */
function PartnerForm({ partner, adapters, onClose, onSaved }: { partner: Partner | undefined; adapters: Adapter[]; onClose(): void; onSaved(): void }) {
	const { t, dateTime } = useI18n();
	const { tenant } = useWorkspace();
	const failed = useFailure();
	const label = useLabel();
	const change = usePartnerChange();
	const [kind, setKind] = useState(partner?.adapter ?? adapters[0]?.kind ?? "");
	const adapter = adapters.find((item) => item.kind === kind);
	const [name, setName] = useState(partner?.name ?? "");
	const [settings, setSettings] = useState<Record<string, string>>(partner?.settings ?? {});
	const [secrets, setSecrets] = useState<Record<string, string>>({});
	const [newUsers, setNewUsers] = useState<NewUsers>(partner?.new_users ?? "linked_only");
	const [domains, setDomains] = useState((partner?.allow.email_domains ?? []).join(", "));
	const [claims, setClaims] = useState(
		Object.entries(partner?.allow.claims ?? {})
			.map(([key, value]) => `${key}=${value}`)
			.join("\n"),
	);
	const [vouches, setVouches] = useState(partner?.vouches_mfa ?? false);
	const [enabled, setEnabled] = useState(partner?.status !== "disabled");
	const [claimMap, setClaimMap] = useState<Record<ClaimName, string>>(() => {
		const from = (name: ClaimName) => claimText(partner?.claim_map[name]) || claimText(adapter?.default_claims[name]);
		return { subject: from("subject"), email: from("email"), name: from("name"), phone: from("phone"), amr: from("amr") };
	});
	const [refused, setRefused] = useState<{ setting: string; why: string }>();

	const pickAdapter = (next: string) => {
		setKind(next);
		setSettings({});
		setSecrets({});
		const defaults = adapters.find((item) => item.kind === next)?.default_claims;
		setClaimMap({ subject: claimText(defaults?.subject), email: claimText(defaults?.email), name: claimText(defaults?.name), phone: claimText(defaults?.phone), amr: claimText(defaults?.amr) });
	};

	const input = (): PartnerInput => {
		const claimMapOut: ClaimMap = { ...partner?.claim_map };
		for (const field of CLAIM_FIELDS) {
			const path = claimMap[field].trim();
			const before = partner?.claim_map[field] ?? adapter?.default_claims[field] ?? {};
			claimMapOut[field] = path === "" ? {} : { ...before, path };
		}
		const required: Record<string, string> = {};
		for (const line of claims.split("\n")) {
			const [key = "", ...rest] = line.split("=");
			if (key.trim() !== "") required[key.trim()] = rest.join("=").trim();
		}
		const filled = Object.fromEntries(Object.entries(secrets).filter(([, value]) => value !== ""));
		return {
			name: name.trim(),
			...(partner === undefined ? { adapter: kind } : {}),
			settings: Object.fromEntries((adapter?.settings ?? []).filter((item) => !item.secret).map((item) => [item.name, settings[item.name] ?? ""])),
			secrets: filled,
			new_users: newUsers,
			allow: {
				email_domains: domains
					.split(/[,\s]+/)
					.map((domain) => domain.trim().toLowerCase())
					.filter((domain) => domain !== ""),
				claims: required,
			},
			vouches_mfa: vouches,
			claim_map: claimMapOut,
			...(partner === undefined ? {} : { status: enabled ? "active" : "disabled" }),
		};
	};

	const save = useMutation({
		mutationFn: () => change<Partner>(partnerChange(tenant, partner === undefined ? "create" : "update", { id: partner?.id, input: input() })),
		onSuccess: (saved) => {
			if (saved !== undefined) onSaved();
		},
		onError: (error: Error) => {
			if (error instanceof PartnerError && error.setting !== undefined) setRefused({ setting: error.setting, why: error.message });
			else failed(error);
		},
	});
	const submit = (event: FormEvent) => {
		event.preventDefault();
		setRefused(undefined);
		save.mutate();
	};
	const errorFor = (setting: string) =>
		refused?.setting === setting ? (
			<span className="inline-error" role="alert">
				{refused.why}
			</span>
		) : null;
	const field = (setting: AdapterSetting) => {
		const title = label(setting.labels, setting.name);
		if (setting.secret) {
			const state = partner?.secrets[setting.name];
			return (
				<label key={setting.name}>
					{title}
					{state?.set === true && <span className="quiet">{state.set_at === undefined ? t("Set") : t("Set · {date}", { date: dateTime(state.set_at) })}</span>}
					<input
						type="password"
						autoComplete="new-password"
						value={secrets[setting.name] ?? ""}
						placeholder={state?.set === true ? t("Leave empty to keep it") : ""}
						onChange={(event) => setSecrets((current) => ({ ...current, [setting.name]: event.target.value }))}
					/>
					{errorFor(`secrets.${setting.name}`)}
				</label>
			);
		}
		const value = settings[setting.name] ?? "";
		const set = (next: string) => setSettings((current) => ({ ...current, [setting.name]: next }));
		return (
			<label key={setting.name}>
				{title}
				{setting.type === "enum" && setting.options !== undefined ? (
					<select value={value || setting.default || ""} onChange={(event) => set(event.target.value)}>
						{setting.options.map((option) => (
							<option key={option} value={option}>
								{option}
							</option>
						))}
					</select>
				) : setting.type === "text" ? (
					<textarea rows={4} value={value} onChange={(event) => set(event.target.value)} />
				) : (
					<input type={setting.type === "number" ? "number" : setting.type === "url" ? "url" : "text"} value={value} placeholder={setting.default ?? ""} required={setting.required} onChange={(event) => set(event.target.value)} />
				)}
				{errorFor(`settings.${setting.name}`)}
			</label>
		);
	};

	return (
		<Dialog label={partner === undefined ? t("Add a partner") : t("Edit partner")} onClose={onClose} wide>
			<h2>{partner === undefined ? t("Add a partner") : t("Edit partner")}</h2>
			<form className="dialog-body partner-form" onSubmit={submit}>
				<label>
					{t("Name")}
					<input value={name} maxLength={100} required onChange={(event) => setName(event.target.value)} />
					{errorFor("name")}
				</label>
				<label>
					{t("Connection type")}
					<select value={kind} disabled={partner !== undefined} onChange={(event) => pickAdapter(event.target.value)}>
						{adapters.map((item) => (
							<option key={item.kind} value={item.kind}>
								{label(item.labels, item.kind)}
							</option>
						))}
						{partner !== undefined && adapter === undefined && <option value={kind}>{kind}</option>}
					</select>
					{errorFor("adapter")}
				</label>
				{adapter?.settings.map(field)}
				<fieldset>
					<legend>{t("New users")}</legend>
					<label className="with-label">
						<input type="radio" name="new_users" checked={newUsers === "create"} onChange={() => setNewUsers("create")} />
						{t("Create an account on first sign-in")}
					</label>
					<label className="with-label">
						<input type="radio" name="new_users" checked={newUsers === "linked_only"} onChange={() => setNewUsers("linked_only")} />
						{t("Linked accounts only")}
					</label>
				</fieldset>
				<label>
					{t("Allowed email domains")}
					<input value={domains} placeholder="example.com, example.cn" onChange={(event) => setDomains(event.target.value)} />
					{errorFor("allow")}
				</label>
				<label>
					{t("Required claims")}
					<textarea rows={2} value={claims} placeholder="org=acme" onChange={(event) => setClaims(event.target.value)} />
				</label>
				<label className="with-label">
					<input type="checkbox" checked={vouches} onChange={(event) => setVouches(event.target.checked)} />
					{t("Trust the partner's second factor")}
				</label>
				{partner !== undefined && (
					<label className="with-label">
						<input type="checkbox" checked={enabled} onChange={(event) => setEnabled(event.target.checked)} />
						{t("Enabled. Turning it off ends every session it started.")}
					</label>
				)}
				<details>
					<summary>{t("Advanced")}</summary>
					<p className="quiet">{t("Where each value is read from in the partner's claims, as a dotted path.")}</p>
					{CLAIM_FIELDS.map((claim) => (
						<label key={claim}>
							{t(LABELS[claim])}
							<input value={claimMap[claim]} onChange={(event) => setClaimMap((current) => ({ ...current, [claim]: event.target.value }))} />
						</label>
					))}
					{errorFor("claim_map")}
				</details>
				{refused !== undefined && !refused.setting.startsWith("settings.") && !refused.setting.startsWith("secrets.") && !["name", "adapter", "allow", "claim_map"].includes(refused.setting) && (
					<p className="inline-error" role="alert">
						{refused.why}
					</p>
				)}
				<div className="dialog-actions">
					<button type="button" className="ghost" onClick={onClose}>
						{t("Cancel")}
					</button>
					<button type="submit" className="primary" disabled={save.isPending}>
						{t("Save")}
					</button>
				</div>
			</form>
		</Dialog>
	);
}

/** Which member each of the partner's subjects signs in as. */
function PartnerLinks({ partner, onClose }: { partner: Partner; onClose(): void }) {
	const { t, dateTime } = useI18n();
	const { tenant } = useWorkspace();
	const { confirm } = useFeedback();
	const failed = useFailure();
	const client = useQueryClient();
	const change = usePartnerChange();
	const links = useQuery({ queryKey: ["org", tenant, "partners", partner.id, "links"], queryFn: () => listPartnerLinks(tenant, partner.id) });
	const members = useQuery({ queryKey: ["org", tenant, "members"], queryFn: () => listMembers(tenant) });
	const [subject, setSubject] = useState("");
	const [user, setUser] = useState("");
	const refresh = () => void client.invalidateQueries({ queryKey: ["org", tenant, "partners", partner.id, "links"] });
	const add = useMutation({
		mutationFn: () => change(partnerChange(tenant, "link", { id: partner.id, subject: subject.trim(), user })),
		onSuccess: (done) => {
			if (done === undefined) return;
			setSubject("");
			setUser("");
			refresh();
		},
		onError: failed,
	});
	const remove = useMutation({
		mutationFn: async (linked: string) => {
			const ok = await confirm({ title: t("Remove link?"), body: t("After removal, this member's sign-ins through this partner stop working."), action: t("Remove"), danger: true });
			if (!ok) return undefined;
			return change(partnerChange(tenant, "unlink", { id: partner.id, subject: linked })).then(() => true);
		},
		onSuccess: (done) => {
			if (done !== undefined) refresh();
		},
		onError: failed,
	});
	const people = (members.data ?? []).filter((member) => member.kind !== "agent");
	const nameFor = (id: string) => nameOf(people.find((member) => member.user_id === id), id);
	const submit = (event: FormEvent) => {
		event.preventDefault();
		if (subject.trim() !== "" && user !== "") add.mutate();
	};
	return (
		<Dialog label={t("Linked accounts for {name}", { name: partner.name })} onClose={onClose} wide>
			<h2>{t("Linked accounts for {name}", { name: partner.name })}</h2>
			<div className="dialog-body">
				<p className="quiet">{t("Each link says which member a person in the partner's system signs in as.")}</p>
				<form className="add-row" onSubmit={submit}>
					<select aria-label={t("Member")} value={user} onChange={(event) => setUser(event.target.value)}>
						<option value="">{t("Choose a member")}</option>
						{people.map((member) => (
							<option key={member.user_id} value={member.user_id}>
								{nameOf(member)}
							</option>
						))}
					</select>
					<input aria-label={t("Partner account")} placeholder={t("Partner account")} value={subject} onChange={(event) => setSubject(event.target.value)} />
					<button type="submit" className="primary" disabled={subject.trim() === "" || user === "" || add.isPending}>
						{t("Link account")}
					</button>
				</form>
				{links.isPending ? (
					<Skeleton />
				) : (links.data ?? []).length === 0 ? (
					<Empty icon={Link2} title={t("No links yet.")} />
				) : (
					<ul className="rows">
						{(links.data ?? []).map((link) => (
							<li key={link.id} className="row">
								<div className="row-main">
									<span>
										{link.subject} → {nameFor(link.user_id)}
									</span>
									<span className="quiet">{dateTime(link.created_at)}</span>
								</div>
								<button type="button" className="ghost small" aria-label={t("Remove {name}", { name: link.subject })} onClick={() => remove.mutate(link.subject)}>
									<Trash2 size={14} aria-hidden="true" />
								</button>
							</li>
						))}
					</ul>
				)}
			</div>
			<div className="dialog-actions">
				<button type="button" className="primary" onClick={onClose}>
					{t("Done")}
				</button>
			</div>
		</Dialog>
	);
}
