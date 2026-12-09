import type { Comment, ItemEvent, Question } from "./api.ts";

/**
 * A task's Activity: its comments, hand-offs, questions and changes as one list, oldest first. Built here from collab's
 * comments, events and questions, so a task's page tells who did what in one place.
 */
export type Entry =
	| { kind: "comment"; key: string; at: string; actor: string; comment: Comment }
	/** A workflow move, with the comment its maker posted just before it, which reads as its report. */
	| { kind: "handoff"; key: string; at: string; actor: string; event: ItemEvent; report?: Comment }
	| { kind: "question"; key: string; at: string; actor: string; question: Question }
	/** Any other event worth its own line, such as a send or a typed item's move. */
	| { kind: "event"; key: string; at: string; actor: string; event: ItemEvent }
	/** Small changes by one person in a row, on one line. */
	| { kind: "changes"; key: string; at: string; actor: string; events: ItemEvent[] };

/** Changes that fold into a short line. */
export const SMALL_CHANGES = new Set(["link.added", "link.removed", "collaborator.added", "collaborator.removed", "item.updated", "settings.changed"]);

/** How long before a hand-off a comment by its maker still reads as its report. */
export const REPORT_WINDOW_MS = 5 * 60_000;

export type Sources = {
	comments: Comment[];
	/** Whether collab has more comments after these. */
	moreComments: boolean;
	events: ItemEvent[];
	moreEvents: boolean;
	questions: Question[];
};

const time = (at: string) => Date.parse(at);

/**
 * Both lists come oldest first, a page at a time. While one has more, nothing later than its last loaded entry shows, so an
 * entry not yet loaded never turns up above one already shown.
 */
export function cutoff({ comments, moreComments, events, moreEvents }: Sources): number {
	let limit = Number.POSITIVE_INFINITY;
	const lastComment = comments.at(-1);
	const lastEvent = events.at(-1);
	if (moreComments && lastComment !== undefined) limit = Math.min(limit, time(lastComment.created_at));
	if (moreEvents && lastEvent !== undefined) limit = Math.min(limit, time(lastEvent.at));
	return limit;
}

export function activity(sources: Sources): Entry[] {
	const limit = cutoff(sources);
	const within = (at: string) => time(at) <= limit;
	const raw: Entry[] = [
		...sources.comments.filter((comment) => within(comment.created_at)).map((comment): Entry => ({ kind: "comment", key: comment.id, at: comment.created_at, actor: comment.author_id, comment })),
		// A question reads from the question itself, with its answer, so its own events don't show as lines.
		...sources.questions.filter((question) => within(question.asked_at)).map((question): Entry => ({ kind: "question", key: question.id, at: question.asked_at, actor: question.asker, question })),
		...sources.events
			.filter((event) => within(event.at) && event.kind !== "comment.added" && !event.kind.startsWith("question."))
			.map((event): Entry =>
				event.kind === "workflow.moved"
					? { kind: "handoff", key: event.id, at: event.at, actor: event.actor_user_id, event }
					: SMALL_CHANGES.has(event.kind)
						? { kind: "changes", key: event.id, at: event.at, actor: event.actor_user_id, events: [event] }
						: { kind: "event", key: event.id, at: event.at, actor: event.actor_user_id, event },
			),
	];
	// Stable: what happened at the same instant keeps the order above, comments before the move they explain.
	raw.sort((a, b) => time(a.at) - time(b.at));
	return foldChanges(attachReports(raw));
}

/**
 * A comment by whoever makes a hand-off, posted shortly before it with nothing by anyone else between, goes into the
 * hand-off: agents report their work as a comment and then pass the stage, and the two read as one.
 */
function attachReports(entries: Entry[]): Entry[] {
	const out: Entry[] = [];
	const absorbed = new Set<string>();
	for (const [index, entry] of entries.entries()) {
		if (entry.kind !== "handoff") {
			out.push(entry);
			continue;
		}
		let report: Comment | undefined;
		for (const before of entries.slice(0, index).reverse()) {
			if (before.actor !== entry.actor || absorbed.has(before.key)) break;
			if (before.kind === "comment") {
				if (time(entry.at) - time(before.at) <= REPORT_WINDOW_MS) report = before.comment;
				break;
			}
			if (before.kind !== "changes") break;
		}
		if (report === undefined) {
			out.push(entry);
			continue;
		}
		absorbed.add(report.id);
		const at = out.findIndex((each) => each.key === report.id);
		if (at >= 0) out.splice(at, 1);
		out.push({ ...entry, report });
	}
	return out;
}

/** Small changes by the same person, one after another, join on one line. */
function foldChanges(entries: Entry[]): Entry[] {
	const out: Entry[] = [];
	for (const entry of entries) {
		const last = out.at(-1);
		if (entry.kind === "changes" && last?.kind === "changes" && last.actor === entry.actor) {
			out.splice(-1, 1, { ...last, events: [...last.events, ...entry.events] });
		} else {
			out.push(entry);
		}
	}
	return out;
}

/**
 * Who passed each stage on this task, by stage ID: whoever made the latest move out of it. A task sent back and passed
 * again names who passed it last.
 */
export function stageActors(events: ItemEvent[]): Record<string, string> {
	const actors: Record<string, string> = {};
	for (const event of events) {
		if (event.kind !== "workflow.moved") continue;
		const from = event.detail.from_stage;
		// A start or a move to a stage by hand isn't anyone doing the stage.
		if (typeof from !== "string" || from === "" || event.detail.reason === "auto_start") continue;
		actors[from] = event.actor_user_id;
	}
	return actors;
}

/**
 * A task's stages as its diagram names them: who passed each stage they did, who holds the current one, and for stages not
 * reached yet, the workflow's holders.
 */
export function taskHolders<S extends { id: string; holders: string[] }>(stages: S[], current: string | undefined, owners: string[], actors: Record<string, string>): S[] {
	return stages.map((stage) => {
		if (stage.id === current) return owners.length > 0 ? { ...stage, holders: owners } : stage;
		const actor = actors[stage.id];
		return actor === undefined ? stage : { ...stage, holders: [actor] };
	});
}
