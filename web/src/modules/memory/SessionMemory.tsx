import { useMutation } from "@tanstack/react-query";
import { BrainCircuit } from "lucide-react";
import { useState } from "react";
import type { SessionInfo } from "../../lib/agent.ts";
import { rpc } from "../../lib/api.ts";
import { useI18n } from "../../lib/i18n.tsx";
import { useFeedback } from "../../lib/ui.tsx";
import { useRefreshSessions } from "../../shell/workspace.ts";
import { memoryOff, withMemory } from "./logic.ts";

/**
 * A conversation's 不使用记忆: kept in the session's `metadata.memory`, which the harness reads before each turn, so
 * a change counts from the next message. While it's off, the header says so.
 */
export function SessionMemory({ session, agent }: { session: SessionInfo; agent: string }) {
	const { t, describe } = useI18n();
	const { toast } = useFeedback();
	const refresh = useRefreshSessions();
	// What was just chosen, until the session list brings it back.
	const [chosen, setChosen] = useState<boolean>();
	const off = chosen ?? memoryOff(session.metadata);
	const set = useMutation({
		mutationFn: (next: boolean) => rpc(agent, "session.update", { metadata: withMemory(session.metadata, next) }, session.sessionId),
		onMutate: (next) => setChosen(next),
		onSuccess: refresh,
		onError: (error: Error) => {
			setChosen(undefined);
			toast(describe(error));
		},
	});
	return (
		<>
			{off && (
				<span className="chip muted" role="status" data-testid="memory-off">
					<BrainCircuit size={13} aria-hidden="true" />
					{t("Memory is off")}
				</span>
			)}
			<button type="button" className="ghost small" aria-pressed={off} disabled={set.isPending} onClick={() => set.mutate(!off)} data-testid="memory-toggle">
				{t("Don't use memory")}
			</button>
		</>
	);
}
