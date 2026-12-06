import { describe, expect, it } from "vitest";
import { eventKey, eventLabel, runCause } from "./events.ts";

describe("how an agent's run ended, in a notice and the history", () => {
	it("labels a mark by its state", () => {
		expect(eventLabel("work.agent_stalled")).toBe("An agent teammate stopped without acting");
		expect(eventLabel("work.agent_stalled", { state: "done" })).toBe("An agent teammate stopped without acting");
		expect(eventLabel("work.agent_stalled", { state: "failed", reason: "time_limit" })).toBe("An agent teammate's run failed");
		expect(eventLabel("work.agent_stalled", { state: "skipped" })).toBe("An agent teammate's run was skipped");
		expect(eventKey({ kind: "work.agent_stalled", detail: { state: "stopped" } })).toBe("work.agent_stalled.stopped");
	});
	it("labels a resume, and a run it woke", () => {
		expect(eventLabel("agent.resumed")).toBe("Resumed an agent teammate");
		expect(runCause("work.resumed", "Ada", (text, values) => text.replace("{name}", String(values?.name)))).toBe("Ada asked it to carry on");
	});
	it("keeps other kinds as they were", () => {
		expect(eventLabel("comment.added", { comment_id: "cmt_1" })).toBe("Added a comment");
		expect(eventLabel("something.new")).toBe("something.new");
	});
});
