import { useEffect, useMemo, useState } from "react";
import { request } from "../lib/api.ts";
import { useI18n } from "../lib/i18n.tsx";
import { load, save } from "../lib/storage.ts";
import { Setting } from "../lib/ui.tsx";
import { nameOf, useModules } from "../modules/index.tsx";
import { SHORTCUT } from "../kit/command.tsx";
import { useWorkspace } from "./workspace.ts";

/** Workbench's own preferences. Language, theme and the account are on the account page, the same for every app. */
export function Settings() {
	const { t } = useI18n();
	const { agent, agents, setAgent } = useWorkspace();
	const modules = useModules();
	const [notify, setNotify] = useState(load("notify") === "on");
	const supported = "Notification" in window;
	const blocked = supported && window.Notification.permission === "denied";
	return (
		<div className="page settings account-page">
			<header className="page-head">
				<h1>{t("Workbench settings")}</h1>
			</header>
			{agents.length > 1 && (
				<section className="card">
					<h2>{t("Agent")}</h2>
					<Setting title={t("Default agent")} hint={t("Where new conversations go, and whose conversations the sidebar lists.")}>
						<select aria-label={t("Agent")} value={agent} onChange={(event) => setAgent(event.target.value)}>
							{agents.map((option) => (
								<option key={option.name} value={option.name}>
									{option.title ?? option.name}
								</option>
							))}
						</select>
					</Setting>
				</section>
			)}
			{modules.map(({ id, PersonalSettings }) => PersonalSettings !== undefined && <PersonalSettings key={id} />)}
			<section className="card">
				<h2>{t("Calls")}</h2>
				<GreetingSetting />
			</section>
			<AutoApplySetting />
			{modules.length > 0 && (
				<section className="card">
					<h2>{t("Notifications")}</h2>
					<Setting title={t("Browser notifications")} hint={blocked ? t("Blocked") : t("Tell me about new tasks when this tab is in the background.")}>
						<label className="switch">
							<span className="sr-only">{t("Browser notifications")}</span>
							<input
								type="checkbox"
								role="switch"
								checked={notify}
								disabled={!supported || blocked}
								onChange={async (event) => {
									const wanted = event.target.checked;
									if (wanted && (await window.Notification.requestPermission()) !== "granted") return;
									setNotify(wanted);
									save("notify", wanted ? "on" : undefined);
								}}
							/>
							<span aria-hidden="true" />
						</label>
					</Setting>
				</section>
			)}
			<section className="card">
				<h2>{t("Keyboard shortcuts")}</h2>
				<Setting title={t("Search and jump anywhere")}>
					<kbd>{SHORTCUT}</kbd>
				</Setting>
				<Setting title={t("Send")}>
					<kbd>Enter</kbd>
				</Setting>
				<Setting title={t("New line")}>
					<kbd>Shift Enter</kbd>
				</Setting>
			</section>
		</div>
	);
}

/**
 * Where your assistant acts without asking: one switch per module that lists auto_apply, all off until you turn one on.
 * The auth service keeps the choice, so it reaches your assistant wherever it runs, within a minute.
 */
function AutoApplySetting() {
	const { t } = useI18n();
	const { config } = useWorkspace();
	const modules = useModules();
	const offered = useMemo(
		() =>
			config.modules
				.filter((m) => (m.features ?? []).includes("auto_apply") && m.action_prefix)
				.map((m) => {
					const known = modules.find((module) => module.id === m.id);
					return { prefix: m.action_prefix as string, name: t(known === undefined ? m.id : nameOf(known)) };
				})
				.sort((a, b) => a.prefix.localeCompare(b.prefix)),
		[config.modules, modules, t],
	);
	const [chosen, setChosen] = useState<string[]>();
	useEffect(() => {
		if (offered.length === 0) return;
		request<{ modules?: string[] }>("/api/auto-apply").then(
			(saved) => setChosen(saved.modules ?? []),
			() => setChosen([]),
		);
	}, [offered.length]);
	if (offered.length === 0) return null;
	const toggle = (prefix: string, on: boolean) => {
		const before = chosen ?? [];
		const next = on ? [...new Set([...before, prefix])].sort() : before.filter((p) => p !== prefix);
		setChosen(next);
		void request("/api/auto-apply", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ modules: next }) }).catch(() => setChosen(before));
	};
	return (
		<section className="card" data-testid="settings-auto-apply">
			<h2>{t("Let your assistant act without asking")}</h2>
			<p className="quiet">{t("When it's on, your assistant makes changes for you with no draft to confirm, such as sending or commenting. Only some can be undone. Everything it does is listed under Done for you.")}</p>
			{offered.map(({ prefix, name }) => (
				<Setting key={prefix} title={name}>
					<label className="switch">
						<span className="sr-only">{t("Let your assistant act without asking in {name}", { name })}</span>
						<input
							type="checkbox"
							role="switch"
							data-testid={`auto-apply-${prefix}`}
							checked={chosen?.includes(prefix) ?? false}
							disabled={chosen === undefined}
							onChange={(event) => toggle(prefix, event.target.checked)}
						/>
						<span aria-hidden="true" />
					</label>
				</Setting>
			))}
		</section>
	);
}

type Greeting = "personal" | "simple" | "off";

/** How an agent greets you on a call. The auth service keeps it, so it's the same in every app. */
function GreetingSetting() {
	const { t } = useI18n();
	const [greeting, setGreeting] = useState<Greeting>();
	useEffect(() => {
		request<{ greeting?: Greeting }>("/api/preferences").then(
			(saved) => setGreeting(saved.greeting ?? "personal"),
			() => setGreeting("personal"),
		);
	}, []);
	const choose = (next: Greeting) => {
		const before = greeting;
		setGreeting(next);
		void request("/api/preferences", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ greeting: next }) }).catch(() => setGreeting(before));
	};
	return (
		<Setting title={t("Greeting on calls")} hint={t("When you start a call, the agent can greet you by name and mention your work, greet you simply, or wait for you to speak.")}>
			<select aria-label={t("Greeting on calls")} value={greeting ?? "personal"} disabled={greeting === undefined} onChange={(event) => choose(event.target.value as Greeting)} data-testid="settings-greeting">
				<option value="personal">{t("By name, with my work")}</option>
				<option value="simple">{t("Simple")}</option>
				<option value="off">{t("No greeting")}</option>
			</select>
		</Setting>
	);
}
