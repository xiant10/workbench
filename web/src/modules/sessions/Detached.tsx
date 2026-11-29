import { useQuery } from "@tanstack/react-query";
import { History, MessageSquareOff, Send } from "lucide-react";
import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { Markdown } from "../../conversation/Markdown.tsx";
import { continueConversation } from "../../lib/agent.ts";
import { useI18n } from "../../lib/i18n.tsx";
import { Empty, Skeleton, useFeedback } from "../../lib/ui.tsx";
import { useRefreshSessions, useWorkspace } from "../../shell/workspace.ts";
import { archivedMessages, archivedSession } from "./api.ts";

/**
 * A conversation whose replica is gone: its history from the archive, read only, and Continue, which starts a new
 * conversation with that history. Typing a message continues it first, then sends the message there.
 */
export function Detached({ agent, sessionId }: { agent: string; sessionId: string }) {
	const { t, describe } = useI18n();
	const { path } = useWorkspace();
	const refresh = useRefreshSessions();
	const navigate = useNavigate();
	const { toast } = useFeedback();
	const header = useQuery({ queryKey: ["archive", sessionId], queryFn: () => archivedSession(sessionId), retry: false });
	const messages = useQuery({ queryKey: ["archive", sessionId, "messages"], queryFn: () => archivedMessages(sessionId), retry: false });
	const [draft, setDraft] = useState("");
	const [busy, setBusy] = useState(false);
	const title = header.data?.title || t("Conversation");

	const go = (id: string) => {
		refresh();
		navigate(path(`c/${id}`), { replace: true });
	};
	const carryOn = async (text?: string) => {
		setBusy(true);
		try {
			const next = await continueConversation(agent, sessionId, title, text);
			if (next !== undefined) return go(next);
			// Another tab or device continued it first: open that one.
			const by = (await archivedSession(sessionId)).continued_by;
			if (by !== undefined && by !== "") return go(by);
			toast(t("This conversation can't be continued right now."));
		} catch (error) {
			toast(describe(error as Error));
		} finally {
			setBusy(false);
		}
	};

	if (header.isError || messages.isError) {
		return (
			<div className="page">
				<Empty icon={MessageSquareOff} title={t("This conversation is gone.")}>
					<Link className="button primary" to={path()}>
						{t("New conversation")}
					</Link>
				</Empty>
			</div>
		);
	}
	const continued = header.data?.continued_by;
	return (
		<div className="conversation" data-testid="detached-conversation">
			<div className="conversation-main">
				<header className="conversation-head">
					<h1>{title}</h1>
				</header>
				<div className="banner">
					<History size={15} aria-hidden="true" />
					{continued ? t("This conversation continues in a new one.") : t("This conversation was kept in the archive when its server was retired. Continue it to keep talking.")}{" "}
					{continued ? (
						<Link className="link" to={path(`c/${continued}`)}>
							{t("Open it")}
						</Link>
					) : (
						<button type="button" className="link" disabled={busy} onClick={() => void carryOn()}>
							{t("Continue conversation")}
						</button>
					)}
				</div>
				<div className="transcript" aria-label={t("Conversation")}>
					{messages.data === undefined ? (
						<Skeleton rows={4} />
					) : (
						messages.data.map((message) => (
							<div key={message.id} className={`line ${message.role}`}>
								{message.role === "assistant" ? <Markdown text={message.text} /> : <p>{message.text}</p>}
							</div>
						))
					)}
				</div>
				{!continued && (
					<form
						className="composer"
						onSubmit={(event) => {
							event.preventDefault();
							if (draft.trim() !== "" && !busy) void carryOn(draft);
						}}
					>
						<textarea aria-label={t("Message")} placeholder={t("Ask the assistant")} value={draft} onChange={(event) => setDraft(event.target.value)} rows={2} />
						<button type="submit" className="button primary" disabled={busy || draft.trim() === ""} aria-label={t("Send")}>
							<Send size={15} aria-hidden="true" />
						</button>
					</form>
				)}
			</div>
		</div>
	);
}
