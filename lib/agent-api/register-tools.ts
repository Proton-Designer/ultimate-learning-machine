import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { TOOL_INPUT_SCHEMAS, buildOperationSpec, type ParsedToolArgs } from "./operations";
import type { AgentToolName } from "./tool-names";
import { runMcpTool } from "@/lib/mcp/tool-wrapper";
import type { AuthInfoLike } from "@/lib/mcp/auth-info";

/** The one place the MCP server learns its tools. Every tool runs through the operation core (scope, rate limit, audit) with the person's own client. */
type McpServerLike = {
  registerTool: (name: string, config: { title: string; description: string; inputSchema: never }, handler: (args: never, ctx: { http?: { authInfo?: AuthInfoLike } }) => Promise<never>) => unknown;
};

function run<T extends AgentToolName>(serviceClient: SupabaseClient, tool: T, args: ParsedToolArgs[T], authInfo: AuthInfoLike | undefined) {
  const spec = buildOperationSpec(tool, args);
  return runMcpTool(serviceClient, authInfo, spec.toolName, spec.operation, spec.requiredScope, spec.args, spec.run);
}

export function registerAgentTools(server: unknown, serviceClient: SupabaseClient): void {
  const s = server as McpServerLike;
  s.registerTool(
    "list_capabilities",
    {
      title: "List capabilities",
      description:
        "Call first with no arguments: returns today's local date and time zone and the domains with their entities. Call with a domain for each entity's fields, filters and limits.",
      inputSchema: TOOL_INPUT_SCHEMAS.list_capabilities as never,
    },
    async (args, ctx) => run(serviceClient, "list_capabilities", args as ParsedToolArgs["list_capabilities"], ctx.http?.authInfo) as never,
  );
  s.registerTool(
    "read",
    {
      title: "Read",
      description:
        "Read one entity: a page of up to 20 rows {items, has_more, cursor, total}, or one row by id. detail: ids | summary (default) | full; fields narrows further. filter: equality on filterable_fields, or {gte, lte} on range_filterable_fields. Some entities (book text, sections) must be read inside one book: filter.book_id. Invalid names are rejected with the valid set named in the error.",
      inputSchema: TOOL_INPUT_SCHEMAS.read as never,
    },
    async (args, ctx) => run(serviceClient, "read", args as ParsedToolArgs["read"], ctx.http?.authInfo) as never,
  );
}
