import { ApiError, newTurnId, rpc } from "./api.ts";
import type { Pending } from "../conversation/reducer.ts";
import { imageURLs, rememberSent } from "../conversation/sentImages.ts";

export type SessionInfo = {
	sessionId: string;
	profile: string;
	createdAt: number;
	lastActiveAt: number;
	busy: boolean;
	archived?: boolean;
	/** Its replica is gone; it's read from the archive and continues in a new session (`contracts/sessions/`). */
	detached?: boolean;
	/** `ref` is `<module>:<type>:<id>`. `workItemId` is what older sessions hold. */
	/** What this session's harness supports. Older harnesses don't say, and support everything. */
	capabilities?: string[];
	/** `skillDraft` marks a skill editor's private test conversation. */
	metadata?: { title?: string; pinned?: boolean; ref?: string; workItemId?: string; skillDraft?: string };
	/** Nothing has been sent to it yet, as the agent contract says. Older harnesses don't say. */
	empty?: boolean;
};

/** A conversation's title, when it has one a person can read: a blank one is none. */
export function sessionTitle(session: SessionInfo | undefined): string | undefined {
	const title = session?.metadata?.title?.trim();
	return title === undefined || title === "" ? undefined : title;
}

/** How long a conversation nothing was sent to stays in the history: long enough for a call to start talking. */
export const EMPTY_KEPT_MS = 10 * 60 * 1000;

/**
 * Whether the history lists a conversation: not one nothing was ever sent to, unless it's the one open now or was
 * created in the last `EMPTY_KEPT_MS`.
 */
export function inHistory(session: SessionInfo, open: string | undefined, now = Date.now()): boolean {
	return session.empty !== true || session.sessionId === open || session.busy || now - session.createdAt < EMPTY_KEPT_MS;
}

export type TurnUsage = { totalTokens?: number };

export type TranscriptMessage =
	/** `usage` is what the turn this message started spent. */
	| { id: number; role: "user"; text: string; images?: number; imageIds?: string[]; turnId?: string; requestId?: string; at?: number; usage?: TurnUsage }
	| { id: number; role: "assistant"; text: string; stopReason: string; error?: string; source?: string; at?: number; model?: string }
	| { id: number; role: "tool"; callId: string; name: string; isError: boolean }
	/** What a background task told its parent. Sent as a user message so the model reads it, but nobody said it. */
	| { id: number; role: "task"; kind: "report" | "note"; taskId: string; name: string; status?: string; text: string }
	| { id: number; role: "compaction" };

export type BackgroundTask = { taskId: string; name: string; status: string };

export type FlowNodeKind = "start" | "extract" | "tool" | "parallel" | "switch" | "ask_user" | "llm_reply";

export type FlowExtractField = {
	pattern?: string;
	keywords?: Record<string, string | boolean>;
	fallbackInput?: boolean;
	default?: string | boolean;
};

export type FlowParallelCall = {
	id: string;
	label: string;
	labelZh?: string;
	tool: string;
	args?: Record<string, unknown>;
	when?: string;
	storeAs?: string;
};

export type FlowSwitchBranch = {
	id: string;
	label: string;
	labelZh?: string;
	when: string;
	target: string;
};

export type FlowNode = {
	id: string;
	kind: FlowNodeKind;
	label: string;
	labelZh?: string;
	description?: string;
	descriptionZh?: string;
	tools?: string[];
	extract?: Record<string, FlowExtractField>;
	call?: {
		tool: string;
		args?: Record<string, unknown>;
		storeAs?: string;
	};
	parallel?: FlowParallelCall[];
	branches?: FlowSwitchBranch[];
	defaultTarget?: string;
	promptTemplate?: string;
	promptTemplateZh?: string;
};

export type FlowEdge = {
	id: string;
	source: string;
	target: string;
	label?: string;
	labelZh?: string;
	branch?: string;
};

export type SkillFlow = {
	id: string;
	title: string;
	titleZh?: string;
	/** Set on a workflow made here; it becomes a new skill's description. */
	description?: string;
	mode: "deterministic" | "guided";
	triggerKeywords?: string[];
	nodes: FlowNode[];
	edges: FlowEdge[];
};

export type FlowStepStatus = "pending" | "running" | "completed" | "skipped" | "needs_input" | "failed";

export type FlowStepToolCall = {
	name?: string;
	tool?: string;
	label?: string;
	labelZh?: string;
	status: "running" | "done" | "completed" | "skipped" | "failed";
	durationMs?: number;
	summary?: string;
	isError?: boolean;
};

export type FlowStepTrace = {
	stepId?: string;
	nodeId?: string;
	status: FlowStepStatus;
	startedAt?: number;
	finishedAt?: number;
	durationMs?: number;
	branchId?: string;
	branchChosen?: string;
	toolCalls?: FlowStepToolCall[];
	summary?: string;
	outputSummary?: string;
	error?: string;
};

export type FlowRunTrace = {
	runId?: string;
	flowId?: string;
	skill?: string;
	skillName?: string;
	title?: string;
	titleZh?: string;
	mode: "deterministic" | "guided";
	status: "running" | "completed" | "needs_input" | "failed";
	startedAt: number;
	finishedAt?: number;
	totalDurationMs?: number;
	durationMs?: number;
	llmCallsSaved?: number;
	parallelToolsRun?: number;
	flow?: SkillFlow;
	steps: FlowStepTrace[] | Record<string, FlowStepTrace>;
	variables?: Record<string, unknown>;
};

export type SkillEntry = {
	name: string;
	description: string;
	tools?: string[];
	flow?: SkillFlow;
	/** Set when this tenant's published version changed or added the skill. */
	source?: { kind: "override" | "custom"; version: number; digest: string };
};

/** Whether a session can do something. Unknown counts as yes, so the page doesn't lose controls before a session loads. */
export function supports(session: Pick<SessionInfo, "capabilities"> | undefined, capability: string): boolean {
	return session?.capabilities === undefined || session.capabilities.includes(capability);
}

export type AgentEntry = { name: string; title?: string };

/**
 * Who this tenant can talk to. A gateway answers for every agent. Separate harnesses each answer for themselves, and
 * one that can't answer yet still counts as its configured name.
 */
export async function listAgents(configured: string[]): Promise<{ agents: AgentEntry[]; defaultAgent?: string }> {
	const answers = await Promise.allSettled(configured.map((agent) => rpc<{ agents: AgentEntry[]; defaultAgent?: string }>(agent, "agents.list")));
	const agents = new Map<string, AgentEntry>();
	let defaultAgent: string | undefined;
	answers.forEach((answer, index) => {
		if (answer.status === "rejected") {
			agents.set(configured[index] ?? "", { name: configured[index] ?? "" });
			return;
		}
		for (const agent of answer.value.agents) agents.set(agent.name, agent);
		if (answer.value.defaultAgent !== "") defaultAgent ??= answer.value.defaultAgent;
	});
	return { agents: [...agents.values()], ...(defaultAgent === undefined ? {} : { defaultAgent }) };
}

export type SessionDetails = SessionInfo & {
	parked: number;
	usage: { models?: Record<string, unknown> };
	taskUsage?: unknown;
	tasks: (BackgroundTask & { startedAt: number; activeAt: number })[];
	flow?: FlowRunTrace;
};

export type PromptInput = string | ({ type: "text"; text: string } | { type: "image"; data: string; mimeType: string })[];

export type Admission = { turnId: string; submissionId?: number; placement?: "queued" | "placed" | "answered" };

const TITLE_CHARS = 60;

/**
 * The first non-blank line of the first message, trimmed, cut to 60 characters with "…", as an agent titles a
 * conversation itself (the agent contract's Titles). Empty for a message with no text.
 */
export function titleOf(text: string): string {
	const line = text.split("\n").map((each) => each.trim()).find((each) => each !== "") ?? "";
	const chars = [...line];
	return chars.length > TITLE_CHARS ? `${chars.slice(0, TITLE_CHARS - 1).join("")}…` : line;
}

/** A conversation with nothing said yet, as one that starts with a call is. */
export async function createConversation(agent: string, profile: string, title: string, metadata: Record<string, string> = {}): Promise<string> {
	const { sessionId } = await rpc<{ sessionId: string }>(agent, "session.create", { profile, metadata: { ...metadata, title } });
	return sessionId;
}

export async function startConversation(
	agent: string,
	profile: string,
	input: PromptInput,
	title: string,
	metadata: Record<string, string> = {},
	text?: string,
): Promise<string> {
	const sessionId = await createConversation(agent, profile, title, metadata);
	const turnId = newTurnId();
	const requestId = crypto.randomUUID();
	// The conversation's stream opens only after this, so the agent is told someone will be watching
	// and acknowledges the message anyway.
	await rpc(agent, "session.prompt", { input, requestId, turnId, wait: false, progress: true }, sessionId, turnId);
	rememberSent(requestId, input);
	if (text !== undefined) firstPrompts.set(sessionId, { requestId, turnId, text, images: imageURLs(input).length, input, state: "sending", sentAt: Date.now() });
	return sessionId;
}

/**
 * A new conversation that continues `from`, whose replica is gone, starting with its history from the archive, and
 * then, if given, sends `text` there. Answers the new session, or `undefined` when one already continues it, which the
 * archive names.
 */
export async function continueConversation(agent: string, from: string, title: string, text?: string): Promise<string | undefined> {
	let sessionId: string;
	try {
		({ sessionId } = await rpc<{ sessionId: string }>(agent, "session.create", { continuesFrom: from, metadata: { title } }));
	} catch (error) {
		if (error instanceof ApiError && error.code === "session_continued") return undefined;
		throw error;
	}
	if (text !== undefined && text.trim() !== "") {
		const input: PromptInput = [{ type: "text", text }];
		const turnId = newTurnId();
		const requestId = crypto.randomUUID();
		await rpc(agent, "session.prompt", { input, requestId, turnId, wait: false, progress: true }, sessionId, turnId);
		firstPrompts.set(sessionId, { requestId, turnId, text, images: 0, input, state: "sending", sentAt: Date.now() });
	}
	return sessionId;
}

/**
 * The prompt a conversation was started with, for the page that opens it. An agent may not have written the message to
 * the transcript yet, and the page would show nothing until the reply began.
 */
const firstPrompts = new Map<string, Pending>();

export function takeFirstPrompt(sessionId: string): Pending | undefined {
	const pending = firstPrompts.get(sessionId);
	firstPrompts.delete(sessionId);
	return pending;
}
