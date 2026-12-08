import type { AgentConfigContent, PolicyRule } from "./api.ts";

/**
 * What an agent, or a teammate, can actually reach: one verdict per tool, joined from what each owner serves. The
 * agent's tools come from its harness (`skills.tools`, each with the module or server that owns it), the configuration
 * and kept tools from t10-agent-control, policy rules from the tenant's policy, and connectors with their sign-in kind.
 * It enforces nothing: the harness and ai-gateway-tools do. See the workspace's openspec change improve-agent-setup.
 */

export type ToolList = NonNullable<AgentConfigContent["tools"]>;

/** `*` matches any run of characters, as control and the tool gateway match. */
export const glob = (pattern: string, value: string) => new RegExp(`^${pattern.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*")}$`).test(value);
const any = (patterns: readonly string[] | undefined, key: string) => (patterns ?? []).some((pattern) => glob(pattern, key));

/**
 * Whether a configuration's tool list lets a tool be offered and called, by the rule in the workspace's
 * `contracts/agent/tool-lists.json`: deny mode allows what `off` doesn't match, with `on` and kept tools winning;
 * allow mode allows only what `on` or the kept tools match; any other mode allows nothing.
 */
export function toolAllowed(tools: ToolList | undefined, keep: readonly string[], key: string): boolean {
	const mode = tools?.mode ?? "deny";
	if (mode === "deny") return !any(tools?.off, key) || any(tools?.on, key) || any(keep, key);
	if (mode === "allow") return any(tools?.on, key) || any(keep, key);
	return false;
}

/** One tool the agent has, as its harness lists it. `server` is the MCP server the harness reaches it through. */
export type ReachTool = { owner: string; tool: string; server?: string; description?: string };

/** A tenant connector assigned to the agent: `name` is the owner its tools carry. */
export type ReachConnector = { id: string; name: string; title: string; perPerson: boolean; connected?: boolean };

export type Verdict =
	| { kind: "kept" }
	| { kind: "off" }
	| { kind: "denied"; rule: string; partial: boolean }
	| { kind: "not_for_teammate"; connector: string }
	| { kind: "approve"; rule: string; approvers: string[]; partial: boolean }
	| { kind: "connect"; connector: string }
	| { kind: "offered" };

export type ReachInput = {
	/** The platform agent: its own page, or the one a teammate is built on. */
	agent: string;
	/** A teammate runs as its own agent account; an agent's page is about people's runs. */
	surface: "agent" | "teammate";
	tools: readonly ReachTool[];
	/** The configuration shown: the admin's draft while they edit one, else the published version. */
	content: AgentConfigContent;
	/** The published version, so a verdict the draft changes can be marked. */
	published?: AgentConfigContent;
	/** Tools no configuration turns off: the agent's keepTools, plus teammateKeepTools for a teammate. */
	keep: readonly string[];
	rules: readonly PolicyRule[];
	connectors: readonly ReachConnector[];
	/** The tools the agent had when its configuration was last published, when known. */
	known?: readonly string[];
};

export type ReachRow = { key: string; owner: string; tool: string; description: string; verdict: Verdict; changed: boolean; isNew: boolean };

/** The first rule that matches a tool for this kind of principal, as the tool gateway reads them: in order. */
function ruleFor(rules: readonly PolicyRule[], agent: string, principal: "person" | "agent", tool: ReachTool): PolicyRule | undefined {
	return rules.find((rule) => {
		if ((rule.agent ?? "") !== "" && rule.agent !== agent) return false;
		if ((rule.principal ?? "") !== "" && rule.principal !== principal) return false;
		const server = glob(rule.server, tool.owner) || (tool.server !== undefined && glob(rule.server, tool.server));
		return server && glob(rule.tool, tool.tool);
	});
}

/** One tool's verdict under one configuration: the first that applies, in the spec's order. */
export function verdictOf(input: Omit<ReachInput, "tools" | "published" | "known">, tool: ReachTool): Verdict {
	const key = `${tool.owner}:${tool.tool}`;
	// A kept tool beats the configuration's lists, never the tenant's policy, which the gateway still applies to it.
	const kept = any(input.keep, key);
	if (!kept && !toolAllowed(input.content.tools, input.keep, key)) return { kind: "off" };
	const rule = ruleFor(input.rules, input.agent, input.surface === "teammate" ? "agent" : "person", tool);
	const partial = (rule?.trigger?.length ?? 0) > 0;
	if (rule?.effect === "deny") return { kind: "denied", rule: rule.id, partial };
	const connector = input.connectors.find((c) => c.name === tool.owner);
	if (connector?.perPerson === true && input.surface === "teammate") return { kind: "not_for_teammate", connector: connector.id };
	// Absent approvers are the run's person and the automation's owners, as governance reads them.
	if (rule?.effect === "approve") return { kind: "approve", rule: rule.id, approvers: rule.approvers ?? ["principal", "owners"], partial };
	if (connector?.perPerson === true && input.surface === "agent" && connector.connected !== true) return { kind: "connect", connector: connector.id };
	return kept ? { kind: "kept" } : { kind: "offered" };
}

const same = (a: Verdict, b: Verdict) => JSON.stringify(a) === JSON.stringify(b);

/** Every tool's verdict, by owner then name. */
export function reach(input: ReachInput): ReachRow[] {
	const allow = (input.content.tools?.mode ?? "deny") === "allow";
	return [...input.tools]
		.sort((a, b) => a.owner.localeCompare(b.owner) || a.tool.localeCompare(b.tool))
		.map((tool) => {
			const key = `${tool.owner}:${tool.tool}`;
			const verdict = verdictOf(input, tool);
			const before = input.published === undefined ? verdict : verdictOf({ ...input, content: input.published }, tool);
			return {
				key,
				owner: tool.owner,
				tool: tool.tool,
				description: tool.description ?? "",
				verdict,
				changed: !same(verdict, before),
				isNew: allow && verdict.kind === "off" && input.known !== undefined && !input.known.includes(key),
			};
		});
}

/**
 * Which tools the agent had at a publish. Nothing records it on the server, so the browser that published keeps the
 * list, by tenant, configuration and version; in another browser no tool is marked new.
 */
export const knownKey = (tenant: string, scope: string, version: number) => `t10.reach.known.${tenant}.${scope}.v${version}`;

export function rememberKnown(storage: Pick<Storage, "setItem">, key: string, tools: readonly string[]) {
	try {
		storage.setItem(key, JSON.stringify(tools));
	} catch {
		// A full or blocked store only loses the "new" marks.
	}
}

export function readKnown(storage: Pick<Storage, "getItem">, key: string): string[] | undefined {
	try {
		const raw = storage.getItem(key);
		const parsed: unknown = raw === null ? undefined : JSON.parse(raw);
		return Array.isArray(parsed) && parsed.every((entry) => typeof entry === "string") ? parsed : undefined;
	} catch {
		return undefined;
	}
}

/** Whether a tool result says the call was simulated: as JSON, or as JSON inside the result's text. */
export function isSimulated(result: unknown): boolean {
	const text = typeof result === "string" ? result : JSON.stringify(result ?? null);
	return /\\*"simulated\\*"\s*:\s*true/.test(text);
}
