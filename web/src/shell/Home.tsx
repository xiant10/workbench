import { useMutation } from "@tanstack/react-query";
import { CalendarDays, FileText, type LucideIcon, Mail, MessageSquare, PartyPopper, Search } from "lucide-react";
import { signIn } from "../kit/session.ts";
import { useRef, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { MicrophoneRefused, useCalls } from "../call/CallProvider.tsx";
import type { ComposerUploads } from "../conversation/attachments.tsx";
import { Composer } from "../conversation/Composer.tsx";
import { rpc } from "../lib/api.ts";
import { filesOf, inHistory, openConversation, sendFirst, type SessionInfo, sessionTitle, startConversation, takesFiles, titleOf } from "../lib/agent.ts";
import { useI18n } from "../lib/i18n.tsx";
import { load } from "../lib/storage.ts";
import { useModules, useResultAction } from "../modules/index.tsx";
import { Drafts } from "./Drafts.tsx";
import { Setup } from "./Setup.tsx";
import { displayName, useRefreshSessions, useSessions, useWorkspace } from "./workspace.ts";

const FINISHED_WINDOW_MS = 7 * 86_400_000;
/** Finished conversations can run to dozens, which would push everything else off the page. */
const RECENT = 4;

const STARTERS: { icon: LucideIcon; label: string; prompt: string }[] = [
	{ icon: FileText, label: "Summarize a document", prompt: "Summarize this document and list the key points:\n\n" },
	{ icon: Mail, label: "Draft an email", prompt: "Draft a clear, friendly email about: " },
	{ icon: CalendarDays, label: "Plan my week", prompt: "Help me plan my week. Here's what's on my plate:\n\n" },
	{ icon: Search, label: "Research a topic", prompt: "Research this topic and give me a short briefing: " },
];

/** Finished since this browser last opened it. Seen state is a convenience, so it stays here. */
function finished(sessions: SessionInfo[]): SessionInfo[] {
	const now = Date.now();
	return sessions.filter((session) => {
		if (session.busy || now - session.lastActiveAt > FINISHED_WINDOW_MS) return false;
		return Number(load(`seen:${session.sessionId}`) ?? 0) < session.lastActiveAt;
	});
}

function greeting(): string {
	const hour = new Date().getHours();
	if (hour < 5) return "Working late, {name}";
	if (hour < 12) return "Good morning, {name}";
	return hour < 18 ? "Good afternoon, {name}" : "Good evening, {name}";
}

export function Home() {
	const { t, ago, describe } = useI18n();
	const { agent, agents, setAgent, profile, me, path, signedOut, isAdmin, config } = useWorkspace();
	const calls = useCalls();
	const modules = useModules();
	const resultAction = useResultAction();
	const navigate = useNavigate();
	const refresh = useRefreshSessions();
	const sessions = useSessions();
	const [taskFrom, setTaskFrom] = useState<string>();
	const [suggestion, setSuggestion] = useState<{ text: string; id: number }>();
	const [attached, setAttached] = useState(0);
	// A file needs a conversation to go to, so the first one attached opens it, and the message is sent there. One
	// never sent stays empty, out of the history, and its files go after a day.
	const uploader = modules.find((m) => m.uploads !== undefined)?.uploads;
	const opened = useRef<{ agent: string; session: Promise<SessionInfo> }>();
	const openUploads = async (): Promise<ComposerUploads | undefined> => {
		if (uploader === undefined) return undefined;
		if (opened.current?.agent !== agent) opened.current = { agent, session: openConversation(agent, profile) };
		let session: SessionInfo;
		try {
			session = await opened.current.session;
		} catch (error) {
			opened.current = undefined;
			throw error;
		}
		if (!takesFiles(session)) return undefined;
		return { upload: (file, onProgress, signal) => uploader.upload(session, file, onProgress, signal), remove: (id) => uploader.remove(session, id) };
	};
	const start = useMutation({
		mutationFn: async ({ input, text, images }: { input: Parameters<typeof startConversation>[2]; text: string; images: number }) => {
			const file = filesOf(input)[0];
			// Pictures with no text are titled "Picture": an agent leaves those untitled, having no language to name them in.
			const title = text.trim() !== "" ? titleOf(text) : file !== undefined ? titleOf(file.name) : images > 0 ? t("Picture") : t("New conversation");
			if (file !== undefined && opened.current?.agent === agent) return sendFirst(agent, (await opened.current.session).sessionId, input, title, text);
			return startConversation(agent, profile, input, title, {}, text);
		},
		onSuccess: (sessionId) => {
			opened.current = undefined;
			refresh();
			navigate(path(`c/${sessionId}`));
		},
	});
	const talk = useMutation({ mutationFn: calls.startNew });
	const openTask = useMutation({
		mutationFn: async (session: SessionInfo) => {
			const page = await rpc<{ messages: { role: string; text?: string }[] }>(agent, "session.messages", { limit: 10 }, session.sessionId);
			return page.messages.filter((message) => message.role === "assistant").at(-1)?.text ?? "";
		},
		onSuccess: setTaskFrom,
	});
	const done = finished(sessions.data ?? []);
	const firstRun = sessions.isSuccess && sessions.data?.length === 0;
	const finishedIds = new Set(done.map((session) => session.sessionId));
	// What finished comes first: it's what a person hasn't seen yet.
	const recent = [...(sessions.data ?? [])].filter((session) => inHistory(session, undefined)).sort((a, b) => Number(finishedIds.has(b.sessionId)) - Number(finishedIds.has(a.sessionId)) || b.lastActiveAt - a.lastActiveAt).slice(0, RECENT);
	const firstName = displayName(me).split(/[\s@]/)[0] ?? "";
	const applyStarter = (text: string) => setSuggestion((previous) => ({ text, id: (previous?.id ?? 0) + 1 }));

	return (
		<div className={firstRun ? "page home" : "page home returning"}>
			<header className="hero">
				<h1>{t(greeting(), { name: firstName })}</h1>
				<p>{t("What would you like to get done?")}</p>
			</header>

			<Composer
				toolbar={<label className="with-label home-agent">{t("Agent")}
				<select value={agent} disabled={start.isPending || talk.isPending || attached > 0} title={attached > 0 ? t("Remove the attached files to choose another agent") : undefined} onChange={(event) => setAgent(event.target.value)}>
					{agents.map((option) => <option key={option.name} value={option.name}>{option.title ?? option.name}</option>)}
				</select>
			</label>}
				suggestion={suggestion}
				draftKey="home"
				mode={signedOut ? "signed-out" : "idle"}
				placeholder={t("Ask the assistant")}
				autoFocus
				{...(uploader === undefined ? {} : { openUploads, onFiles: setAttached })}
				onSend={async (input, text, images) => { await start.mutateAsync({ input, text, images }); }}
				{...(config.voice ? { onVoice: () => talk.mutate(), voiceLabel: t("Start a voice conversation"), voiceStarting: talk.isPending } : {})}
				onSignIn={() => signIn(undefined, "ended")}
			/>
			{start.isError && (
				<p className="inline-error" role="alert">
					{describe(start.error)}
				</p>
			)}
			{talk.isError && (
				<p className="inline-error" role="alert">
					{talk.error instanceof MicrophoneRefused ? t("Allow the microphone to start a voice conversation.") : describe(talk.error)}
				</p>
			)}
			<ul className="starters" aria-label={t("Suggestions")}>
				{STARTERS.map((starter) => (
					<li key={starter.label}>
						<button type="button" disabled={start.isPending} onClick={() => applyStarter(t(starter.prompt))}>
							<starter.icon size={15} aria-hidden="true" />
							{t(starter.label)}
						</button>
					</li>
				))}
			</ul>
			{isAdmin && <Setup />}
			<Drafts />
			{(
				<section className="always">
					<h2>{t("Needs you")}</h2>
					<ul className="rows" data-empty={t("You're all caught up.")}>
						{sessions.isPending && <li className="row" role="status">{t("Loading…")}</li>}
						{sessions.isError && <li className="row" role="alert">{t("Couldn't load this. Try again.")} <button type="button" className="link" onClick={() => void sessions.refetch()}>{t("Retry")}</button></li>}
						{modules.map(({ id, HomeRows }) => HomeRows !== undefined && <HomeRows key={id} />)}
						{modules.map(({ id, WaitingRows }) => WaitingRows !== undefined && <WaitingRows key={`${id}-waiting`} />)}
					</ul>
				</section>
			)}
			{recent.length > 0 && (
				<section>
					<h2>{t("Pick up where you left off")}</h2>
					<ul className="rows">
						{recent.map((session) => {
							const isFinished = finishedIds.has(session.sessionId);
							return (
								<li key={session.sessionId} className="row">
									<span className={isFinished ? "row-icon ok" : "row-icon"}>
										{isFinished ? <PartyPopper size={16} aria-hidden="true" /> : <MessageSquare size={16} aria-hidden="true" />}
									</span>
									<div className="row-main">
										<Link to={path(`c/${session.sessionId}`)}>{sessionTitle(session) ?? t("New conversation")}</Link>
										<span className="quiet">{isFinished ? t("Finished {when}", { when: ago(session.lastActiveAt) }) : ago(session.lastActiveAt)}</span>
									</div>
									{isFinished && resultAction !== undefined && (
										<div className="row-actions">
											<button type="button" className="ghost" onClick={() => openTask.mutate(session)}>
												<resultAction.icon size={15} aria-hidden="true" />
												{t(resultAction.label)}
											</button>
										</div>
									)}
								</li>
							);
						})}
					</ul>
				</section>
			)}
			{taskFrom !== undefined && resultAction !== undefined && <resultAction.Dialog text={taskFrom} onClose={() => setTaskFrom(undefined)} />}
		</div>
	);
}
