import { FlaskConical, Loader2, RotateCcw, Send, ShieldCheck, TriangleAlert, Wrench, X } from "lucide-react";
import { Component, type ReactNode, useEffect, useRef, useState } from "react";
import { Markdown } from "../conversation/Markdown.tsx";
import type { TranscriptMessage } from "../lib/agent.ts";
import { newTurnId, rpc } from "../lib/api.ts";
import { useI18n } from "../lib/i18n.tsx";
import { isSimulated } from "../modules/agents/reach.ts";

const POLL_MS = 1_000;
/** Longest a test turn is waited for before the panel says it's still going. */
const WAIT_MS = 180_000;

/**
 * A private chat with the agent that uses the editor's draft: of one skill, or with `draft`, another of the agent's
 * drafts, such as `{ configDraft: true }` for the agent's customization. The agent reads a draft only for a
 * conversation whose owner wrote it, so nobody else's turns change. Test conversations stay out of the sidebar.
 *
 * With `start`, the panel doesn't chat: each message starts a run somewhere else, such as a teammate's test run on its
 * own account, and the panel only reads it, as that run's observer.
 *
 * A harness that simulates draft conversations says so in the session's `metadata.simulate`, and the panel shows
 * whether a test changes and sends things for real.
 */
export function TestPanel({
	agent,
	name,
	draft,
	prepare,
	onClose,
	start,
	title,
}: {
	agent: string;
	name: string;
	draft?: Record<string, unknown>;
	prepare(): Promise<void>;
	onClose(): void;
	start?: (text: string) => Promise<string>;
	title?: string;
}) {
	const { t, describe } = useI18n();
	const [sessionId, setSessionId] = useState<string>();
	const [simulate, setSimulate] = useState<boolean>();
	/** Each tool call's mark: simulated or not, by call ID, read from its recorded result. */
	const [marks, setMarks] = useState<Record<string, boolean>>({});
	const [messages, setMessages] = useState<TranscriptMessage[]>([]);
	const [input, setInput] = useState("");
	const [running, setRunning] = useState(false);
	const [error, setError] = useState<string>();
	const opened = useRef<string>();
	const end = useRef<HTMLDivElement>(null);

	// The conversations a panel opened are closed when it goes, so they don't pile up.
	useEffect(() => () => void (opened.current !== undefined && rpc(agent, "session.close", {}, opened.current).catch(() => undefined)), [agent]);
	// A block, not an expression: newer browsers return a Promise from scrollIntoView, and React would call it as cleanup.
	useEffect(() => {
		end.current?.scrollIntoView({ block: "end" });
	}, [messages, running]);

	const refresh = async (id: string) => {
		const [page, details] = await Promise.all([
			rpc<{ messages: TranscriptMessage[] }>(agent, "session.messages", { limit: 100 }, id),
			rpc<{ busy: boolean; metadata?: { simulate?: boolean } }>(agent, "session.get", {}, id),
		]);
		// Newest last, as a chat reads.
		setMessages([...page.messages].sort((a, b) => a.id - b.id));
		setSimulate(details.metadata?.simulate === true);
		return details.busy;
	};

	// Reads each finished tool call's recorded result once, to mark the ones the tool gateway only simulated.
	useEffect(() => {
		if (sessionId === undefined || simulate !== true) return;
		for (const message of messages) {
			if (message.role !== "tool" || message.callId in marks) continue;
			setMarks((current) => ({ ...current, [message.callId]: false }));
			void rpc<{ response?: unknown }>(agent, "session.tool", { callId: message.callId }, sessionId)
				.then((payload) => setMarks((current) => ({ ...current, [message.callId]: isSimulated(payload.response) })))
				.catch(() => undefined);
		}
	}, [agent, sessionId, simulate, messages, marks]);

	const send = async () => {
		const text = input.trim();
		if (text === "" || running) return;
		setRunning(true);
		setError(undefined);
		try {
			// The agent must read what the editor shows, so unsaved edits are saved first.
			await prepare();
			let id = sessionId;
			if (start !== undefined) {
				// Each try is its own run, which this panel can read but not drive.
				id = await start(text);
				setSessionId(id);
				setMarks({});
				setInput("");
				setMessages([{ id: Number.MAX_SAFE_INTEGER, role: "user", text }]);
			} else {
				if (id === undefined) {
					({ sessionId: id } = await rpc<{ sessionId: string }>(agent, "session.create", { metadata: { title: t("Test: {name}", { name }), ...(draft ?? { skillDraft: name }) } }));
					opened.current = id;
					setSessionId(id);
				}
				setInput("");
				const turnId = newTurnId();
				setMessages((current) => [...current, { id: Number.MAX_SAFE_INTEGER, role: "user", text }]);
				await rpc(agent, "session.prompt", { input: text, requestId: crypto.randomUUID(), turnId, wait: false }, id, turnId);
			}
			const started = Date.now();
			while (Date.now() - started < WAIT_MS) {
				await new Promise((resolve) => setTimeout(resolve, POLL_MS));
				if (!(await refresh(id))) break;
			}
		} catch (failure) {
			setError(failure instanceof Error ? describe(failure) : String(failure));
		} finally {
			setRunning(false);
		}
	};

	const restart = () => {
		if (opened.current !== undefined) void rpc(agent, "session.close", {}, opened.current).catch(() => undefined);
		opened.current = undefined;
		setSessionId(undefined);
		setSimulate(undefined);
		setMarks({});
		setMessages([]);
		setError(undefined);
	};

	return (
		<aside className="skill-test" aria-label={title ?? t("Test this skill")} data-testid="skill-test">
			<header>
				<strong>
					<FlaskConical size={15} aria-hidden="true" /> {title ?? t("Test this skill")}
				</strong>
				<span>
					<button type="button" className="ghost small" onClick={restart} disabled={running || sessionId === undefined} aria-label={t("New test chat")}>
						<RotateCcw size={13} aria-hidden="true" />
					</button>
					<button type="button" className="ghost small" onClick={onClose} aria-label={t("Close")}>
						<X size={13} aria-hidden="true" />
					</button>
				</span>
			</header>
			<p className="quiet">{t("Only you, using your unpublished changes. Everyone else keeps the published version.")}</p>
			{simulate === true && (
				<p className="skills-notice" role="status" data-testid="test-simulated">
					<ShieldCheck size={14} aria-hidden="true" /> {t("Simulated: nothing is changed or sent")}
				</p>
			)}
			{simulate === false && (
				<p className="skills-notice warn" role="status" data-testid="test-real">
					<TriangleAlert size={14} aria-hidden="true" /> {t("Real effects: what the agent does in this test is done.")}
				</p>
			)}
			<div className="skill-test-log" data-testid="skill-test-log">
				{messages.map((message) =>
					message.role === "user" ? (
						<div key={`u${message.id}`} className="skill-test-user">
							{message.text}
						</div>
					) : message.role === "assistant" ? (
						<div key={`a${message.id}`} className="skill-test-agent">
							{message.text !== "" && <Markdown text={message.text} />}
							{message.error !== undefined && <span className="danger-text">{message.error}</span>}
						</div>
					) : message.role === "tool" ? (
						<div key={`t${message.id}`} className={message.isError ? "skill-test-tool failed" : "skill-test-tool"} data-testid="skill-test-tool">
							<Wrench size={12} aria-hidden="true" /> <code>{message.name}</code>
							{marks[message.callId] === true && (
								<span className="pill" data-testid="skill-test-simulated">
									{message.name.endsWith("_propose") ? t("Simulated, not checked") : t("Simulated")}
								</span>
							)}
						</div>
					) : null,
				)}
				{running && (
					<div className="skill-test-agent quiet">
						<Loader2 size={13} className="spin" aria-hidden="true" /> {t("Working…")}
					</div>
				)}
				{error !== undefined && <div className="danger-text">{error}</div>}
				<div ref={end} />
			</div>
			<form
				className="skill-test-input"
				onSubmit={(e) => {
					e.preventDefault();
					void send();
				}}
			>
				<textarea
					rows={2}
					value={input}
					placeholder={t("Ask what a user would ask")}
					onChange={(e) => setInput(e.target.value)}
					onKeyDown={(e) => {
						if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
							e.preventDefault();
							void send();
						}
					}}
					data-testid="skill-test-input"
				/>
				<button type="submit" className="primary small" disabled={running || input.trim() === "" || (start !== undefined && sessionId !== undefined)} aria-label={t("Send")} data-testid="skill-test-send">
					<Send size={14} aria-hidden="true" />
				</button>
			</form>
		</aside>
	);
}

/** Keeps a failure inside the test panel to the panel, so the editor and its unpublished changes stay on screen. */
export class TestPanelBoundary extends Component<{ message: string; closeLabel: string; onClose(): void; children: ReactNode }, { failed: boolean }> {
	override state = { failed: false };

	static getDerivedStateFromError() {
		return { failed: true };
	}

	override render() {
		if (!this.state.failed) return this.props.children;
		return (
			<aside className="skill-test" role="alert">
				<p className="danger-text">{this.props.message}</p>
				<button type="button" className="ghost small" onClick={this.props.onClose} aria-label={this.props.closeLabel}>
					<X size={13} aria-hidden="true" />
				</button>
			</aside>
		);
	}
}
