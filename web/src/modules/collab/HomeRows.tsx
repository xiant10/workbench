import { useQuery } from "@tanstack/react-query";
import { AlertTriangle, Clock, MessageCircleQuestion, Route, UserCheck, UserX } from "lucide-react";
import { Link } from "react-router-dom";
import { useI18n } from "../../lib/i18n.tsx";
import { usePaged } from "../../lib/paged.tsx";
import { useWorkspace } from "../../shell/workspace.ts";
import { agentOn } from "./agentState.ts";
import { dueDay, itemsPage, listItems, listOffers, today } from "./api.ts";
import { OfferRow, WaitingRow } from "./offers.tsx";
import { StageChip } from "./team.tsx";
import { usePeople } from "./usePeople.ts";

export function HomeRows() {
	const { t, day } = useI18n();
	const { path, me } = useWorkspace();
	const { name } = usePeople();
	const inbox = useQuery({ queryKey: ["offers", "inbox"], queryFn: () => listOffers("inbox") });
	const sent = useQuery({ queryKey: ["offers", "sent"], queryFn: () => listOffers("sent") });
	const owned = usePaged(["items", "owned"], (cursor) => itemsPage("view=owned", cursor));
	// Tasks with a question that waits on this person's answer.
	const asked = useQuery({ queryKey: ["items", "asked"], queryFn: () => listItems("view=asked") });
	// Tasks whose agent teammate stopped without acting, where collab told this person: the workflow's lead, or who sent it.
	const stalled = useQuery({ queryKey: ["items", "stalled"], queryFn: () => listItems("view=stalled") });
	const pending = (Array.isArray(inbox.data) ? inbox.data : []).filter((offer) => offer.state === "pending");
	// Tasks that reached a workflow stage this person holds: their turn, which says more than who assigned it.
	const turns = (Array.isArray(owned.data) ? owned.data : []).filter((item) => item.stage !== undefined && item.stage !== "" && (item.status === "todo" || item.status === "doing"));
	const turnIds = new Set(turns.map((item) => item.id));
	const assigned = (Array.isArray(inbox.data) ? inbox.data : []).filter((offer) => offer.state === "assigned" && offer.to_user_id === me.user_id && !turnIds.has(offer.item_id));
	const declined = (Array.isArray(sent.data) ? sent.data : []).filter((offer) => offer.state === "declined");
	const due = (Array.isArray(owned.data) ? owned.data : []).filter((item) => item.due_at !== null && dueDay(item.due_at) <= today() && (item.status === "todo" || item.status === "doing"));
	return (
		<>
			{[inbox, sent, owned].some((query) => query.isPending) && <li className="row" role="status">{t("Loading…")}</li>}
			{[inbox, sent, owned].some((query) => query.isError) && <li className="row" role="alert">
				{t("Couldn't load this. Try again.")} <button type="button" className="link" onClick={() => { void inbox.refetch(); void sent.refetch(); void owned.refetch(); }}>{t("Retry")}</button>
			</li>}
			{(Array.isArray(asked.data) ? asked.data : []).map((item) => (
				<li key={`asked-${item.id}`} className="row">
					<span className="row-icon accent">
						<MessageCircleQuestion size={16} aria-hidden="true" />
					</span>
					<div className="row-main">
						<Link to={path(`tasks/${item.id}`)}>{t("A question on {title} waits on your answer", { title: item.title })}</Link>
					</div>
				</li>
			))}
			{(Array.isArray(stalled.data) ? stalled.data : []).map((item) => (
				<li key={`stalled-${item.id}`} className="row" data-testid="home-stalled">
					<span className="row-icon warn">
						<AlertTriangle size={16} aria-hidden="true" />
					</span>
					<div className="row-main">
						<Link to={path(`tasks/${item.id}`)}>{t("{name} stopped without acting on {title}", { name: name(agentOn(item) ?? ""), title: item.title })}</Link>
					</div>
				</li>
			))}
			{pending.map((offer) => (
				<OfferRow key={offer.id} offer={offer} />
			))}
			{turns.map((item) => (
				<li key={`turn-${item.id}`} className="row">
					<span className="row-icon accent">
						<Route size={16} aria-hidden="true" />
					</span>
					<div className="row-main">
						<Link to={path(`tasks/${item.id}`)}>{t("Your turn on {title}", { title: item.title })}</Link>
					</div>
					<StageChip item={item} withList />
				</li>
			))}
			{assigned.map((offer) => (
				<li key={offer.id} className="row">
					<span className="row-icon accent">
						<UserCheck size={16} aria-hidden="true" />
					</span>
					<div className="row-main">
						<Link to={path(`tasks/${offer.item_id}`)}>{t("{name} assigned you {title}", { name: name(offer.from_user_id), title: offer.item_title })}</Link>
					</div>
				</li>
			))}
			{declined.map((offer) => (
				<li key={offer.id} className="row">
					<span className="row-icon danger">
						<UserX size={16} aria-hidden="true" />
					</span>
					<div className="row-main">
						<Link to={path(`tasks/${offer.item_id}`)}>{t("{name} declined {title}", { name: name(offer.to_user_id), title: offer.item_title })}</Link>
						{offer.response_note !== "" && <span className="plain quiet">{offer.response_note}</span>}
					</div>
				</li>
			))}
			{due.map((item) => (
				<li key={item.id} className="row">
					<span className="row-icon warn">
						<Clock size={16} aria-hidden="true" />
					</span>
					<div className="row-main">
						<Link to={path(`tasks/${item.id}`)}>{item.title}</Link>
					</div>
					<span className="quiet">{day(item.due_at as string)}</span>
				</li>
			))}
		</>
	);
}

/** Offers this person sent that nobody has answered. They come last, under their own heading, after every module's rows. */
export function WaitingRows() {
	const { t } = useI18n();
	const sent = useQuery({ queryKey: ["offers", "sent"], queryFn: () => listOffers("sent") });
	const waiting = (Array.isArray(sent.data) ? sent.data : []).filter((offer) => offer.state === "pending");
	if (waiting.length === 0) return null;
	return (
		<>
			<li className="rows-heading">
				<h2>{t("Waiting on others")}</h2>
			</li>
			{waiting.map((offer) => (
				<WaitingRow key={offer.id} offer={offer} />
			))}
		</>
	);
}
