import type { RecordRun } from "../automations/api.ts";
import type { Item } from "./api.ts";

/**
 * What the agent teammate that holds a task is doing about it. An agent's turn on a task ends in a pass, a send back, a
 * question or a send; a run that ends with none of them leaves the task with nobody working on it. Collab marks that
 * (`stalled`, from t10-automations' run results) and tells the workflow's lead, so a person can nudge it or step in. A
 * person can also stop a run that's going (halted), which leaves the task where it was. Every state but working, queued
 * and asking needs a person.
 *
 * Collab says who was woken and hasn't acted since (an item's `working`, for 15 minutes), who asked a question, and
 * whose run ended with it still holding the task: a mark that says whether it ended without acting, was stopped (by
 * whom), failed or was skipped (with t10-automations' reason code). A task's own page also reads t10-automations' runs on it, for a tenant admin or the teammate's notices'
 * person, which say a run is going (and which, so it can be stopped), failed, was skipped or was stopped. Lists and
 * boards don't read runs; runners and teammates say an agent can't start.
 */
export type AgentWork = {
	kind: "working" | "queued" | "asking" | "paused" | "no_runner" | "failed" | "skipped" | "halted" | "stopped";
	agent: string;
	/** Since when, where it's known. */
	since?: string;
	/** Whom it asked. */
	to?: string;
	/** t10-automations' own words for a failed or skipped run, where its runs were read. */
	problem?: string;
	/** t10-automations' code for a failed or skipped run, from collab's mark. */
	reason?: string;
	/** The run that's waiting or going, which a person who sees it can stop. */
	run?: string;
	/** Who stopped its last run: halted. */
	by?: string;
};

/** The states a person has to act on. */
export const needsPerson = (work: AgentWork | undefined) => work !== undefined && !["working", "queued", "asking"].includes(work.kind);

const open = (item: Item) => item.status !== "done" && item.status !== "cancelled";

/** The agent teammate that holds an open task, if one does. */
export const agentOn = (item: Item) => (open(item) ? item.owners.find((owner) => owner.startsWith("acc_")) : undefined);

/**
 * Works out an agent's state from a single read of the task and, where the caller reads them, the runs on it. Without
 * runs, a task an agent holds with no state collab knows of shows nothing.
 */
export function agentWork(item: Item, runs: RecordRun[] | undefined, noRunner: Set<string>, paused: Set<string>): AgentWork | undefined {
	const agent = agentOn(item);
	if (agent === undefined) return undefined;
	if (paused.has(agent)) return { kind: "paused", agent };
	if (noRunner.has(agent)) return { kind: "no_runner", agent };
	const latest = (runs ?? []).filter((run) => run.principal === agent).sort((a, b) => Date.parse(b.scheduled_for) - Date.parse(a.scheduled_for))[0];
	if (latest?.state === "running") return { kind: "working", agent, since: latest.scheduled_for, run: latest.id };
	if (latest?.state === "claimed") return { kind: "queued", agent, since: latest.scheduled_for, run: latest.id };
	// Collab counts an agent as working for 15 minutes after it was woken; a run that ended since says it isn't.
	const working = item.working?.find((entry) => entry.user_id === agent);
	const endedSince = working !== undefined && latest?.finished_at != null && Date.parse(latest.finished_at) >= Date.parse(working.since);
	const stall = item.stalled?.find((entry) => entry.user_id === agent);
	if (working !== undefined && !endedSince && (stall === undefined || Date.parse(working.since) > Date.parse(stall.since))) return { kind: "working", agent, since: working.since };
	const asked = item.questions?.find((question) => question.asker === agent && question.state === "open");
	if (asked !== undefined) return { kind: "asking", agent, to: asked.to, since: asked.asked_at };
	if (stall !== undefined) {
		// Collab's mark says how the run ended, so a board shows it without reading runs.
		if (stall.state === "stopped") return { kind: "halted", agent, since: stall.since, ...(stall.stopped_by ? { by: stall.stopped_by } : {}) };
		if (stall.state === "failed" || stall.state === "skipped") return { kind: stall.state, agent, since: stall.since, reason: stall.reason || "error", ...(latest?.problem ? { problem: latest.problem } : {}) };
		return { kind: "stopped", agent, since: stall.since };
	}
	if (latest?.state === "stopped") return { kind: "halted", agent, since: latest.finished_at ?? latest.scheduled_for, by: latest.stopped_by };
	if (latest?.state === "failed" || latest?.state === "skipped") return { kind: latest.state, agent, since: latest.finished_at ?? latest.scheduled_for, problem: latest.problem };
	return undefined;
}

/** Reason codes that mean the teammate can't run until someone reconnects it: Resume would only fail again. */
const RECONNECT = ["consent_ended", "grant_refused", "not_teammate"];

/**
 * Whether Resume can work for an agent's state: "resume" when it can, or what to do instead. Paused and no-runner states
 * are their own kinds, with their own links.
 */
export function resumeOffer(work: AgentWork, now = Date.now()): "resume" | "reconnect" | "used_today" | undefined {
	if (!["stopped", "halted", "failed", "skipped"].includes(work.kind)) return undefined;
	if (work.reason !== undefined && RECONNECT.includes(work.reason)) return "reconnect";
	if (work.reason === "daily_limit" && work.since !== undefined && now - Date.parse(work.since) < 24 * 60 * 60 * 1000) return "used_today";
	return "resume";
}
