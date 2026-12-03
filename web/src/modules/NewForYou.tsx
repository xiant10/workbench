import { useQueryClient } from "@tanstack/react-query";
import { Bell, CheckCheck } from "lucide-react";
import { useState } from "react";
import { Link } from "react-router-dom";
import { useI18n } from "../lib/i18n.tsx";
import { useWorkspace } from "../shell/workspace.ts";
import { useModules } from "./index.tsx";
import { markRead, type Notification, recordPage, useNotifications } from "./useNotifications.ts";
import type { WorkbenchModule } from "./types.ts";

/** Records shown before "Show all". */
const SHOWN = 5;

/**
 * A module's unread notifications at the top of its page, so the count beside its menu entry leads somewhere. They're
 * grouped by the record they're about, newest first, each opening that record when the module has a page for it.
 * Opening one, or marking it read, clears it here, in the count and in the bell.
 */
export function NewForYou({ module: id }: { module: string }) {
	const module = useModules().find((other) => other.id === id);
	return module === undefined ? null : <Unread module={module} />;
}

type Group = { key: string; target?: string; items: Notification[] };

function Unread({ module }: { module: WorkbenchModule }) {
	const { t } = useI18n();
	const { tenant } = useWorkspace();
	const client = useQueryClient();
	const { items } = useNotifications(module);
	const [all, setAll] = useState(false);
	if (items.length === 0) return null;

	// Notifications arrive oldest first; the newest one about a record puts it on top.
	const groups: Group[] = [];
	for (const item of items.toReversed()) {
		const key = item.target ?? item.id;
		const group = groups.find((other) => other.key === key);
		if (group === undefined) groups.push({ key, target: item.target, items: [item] });
		else group.items.push(item);
	}
	const shown = all ? groups : groups.slice(0, SHOWN);
	const read = (ids: string[]) => markRead(client, module.id, tenant, ids);

	return (
		<section className="new-for-you" aria-label={t("New for you")} data-testid="new-for-you">
			<header>
				<h2 className="with-icon">
					<Bell size={14} aria-hidden="true" />
					{t("New for you")}
				</h2>
				<button type="button" className="link with-icon" onClick={() => read(items.map((item) => item.id))}>
					<CheckCheck size={14} aria-hidden="true" />
					{t("Mark all read")}
				</button>
			</header>
			<ul>
				{shown.map((group) => (
					<Row key={group.key} module={module} group={group} onRead={() => read(group.items.map((item) => item.id))} />
				))}
			</ul>
			{groups.length > SHOWN && (
				<button type="button" className="link" onClick={() => setAll(!all)}>
					{all ? t("Show fewer") : t("Show all ({count})", { count: groups.length })}
				</button>
			)}
		</section>
	);
}

function Row({ module, group, onRead }: { module: WorkbenchModule; group: Group; onRead(): void }) {
	const { t } = useI18n();
	const { path } = useWorkspace();
	const modules = useModules();
	const [latest] = group.items;
	if (latest === undefined) return null;
	// A title is the reader's own name for what it's about, such as an automation's, and isn't translated.
	const what = t(module.eventLabel(latest.event.kind));
	const page = recordPage(modules, group.target);
	const [owner, type, id] = group.target?.split(":") ?? [];
	const Name = modules.find((other) => other.id === owner)?.RecordName;
	const name = latest.title ?? (Name !== undefined && type !== undefined && id !== undefined ? <Name type={type} id={id} /> : undefined);
	return (
		<li data-testid="new-for-you-item">
			<span className="new-for-you-what">
				{page === undefined ? <strong>{name ?? what}</strong> : <Link to={path(page)} onClick={onRead}><strong>{name ?? what}</strong></Link>}
				{name !== undefined && <span className="quiet">{what}</span>}
				{group.items.length > 1 && <span className="quiet">· {t("{count} updates", { count: group.items.length })}</span>}
			</span>
			<button type="button" className="link quiet" onClick={onRead}>{t("Mark read")}</button>
		</li>
	);
}
