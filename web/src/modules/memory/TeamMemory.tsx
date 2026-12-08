import type { RecordPanelProps } from "../types.ts";
import { teamRef } from "./logic.ts";
import { ScopeMemory } from "./ScopeMemory.tsx";

/**
 * A work group's 记忆 tab: the team's memory for its members. Owners, as the work group says, also review
 * suggestions and edit, pin, retire and restore anything; other members edit only what they added.
 */
export function TeamMemory({ id, owner, member }: RecordPanelProps) {
	const team = teamRef(id);
	return (
		<section className="memory-panel" data-testid="team-memory">
			<ScopeMemory listing={{ scope: "team", team }} add={{ scope: "team", team }} reviewer={owner} canAdd={member} />
		</section>
	);
}
