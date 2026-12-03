/**
 * The agent-facing tool names, shared by the connector's entry route (app/api/mcp/route.ts registers exactly these). Dependency free so a
 * pure parser can import it without pulling in the tools. lib/agent-api/operations.ts's schema table is typed against this list, so a
 * name added here without a schema fails tsc. (Read tools only for now; the write tools come with the write card.)
 */
export const AGENT_TOOL_NAMES = ["list_capabilities", "read"] as const;

export type AgentToolName = (typeof AGENT_TOOL_NAMES)[number];

export function isAgentToolName(value: string): value is AgentToolName {
  return (AGENT_TOOL_NAMES as readonly string[]).includes(value);
}
