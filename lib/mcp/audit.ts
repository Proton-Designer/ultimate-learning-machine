import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";

export type McpAuditOutcome = "ok" | "error" | "denied";

/** Which door the call came through (the table's CHECK). Same union as lib/agent-api/execute.ts's AgentTransport. */
export type McpAuditTransport = "mcp" | "rest" | "scheduler";

export interface McpAuditEntry {
  userId: string;
  /** Null only for a call that somehow reached here with no resolvable token — should not happen past verifyAccessToken, kept nullable to match the column (the database file's ON DELETE SET NULL). */
  tokenId: string | null;
  /** The literal MCP tool name ("read", "list_capabilities", ...) — generic by design. */
  toolName: string;
  /**
   * The RESOLVED operation (its database file) — e.g. "self_mastery.book.read" —
   * never just `toolName`. team-lead's explicit requirement: under the
   * generic-tool design every call's `tool_name` would read "read" or
   * "write", which guts the audit log's actual purpose (letting the owner
   * see what a possibly-injected model DID, not just which of 7 generic
   * verbs it invoked). Resolved from the call's own args BEFORE dispatch,
   * so even a denied/errored call records what was actually attempted.
   */
  operation: string;
  /** Whatever the caller sent, as given to the tool — untrusted input, logged as-is for the audit trail's own sake, not re-validated here. */
  args: unknown;
  outcome: McpAuditOutcome;
  resultSummary?: string | null;
  /** mcp (/api/mcp), rest (agent REST API), scheduler (scheduled fire). Omitted = "mcp", matching the column default. */
  transport?: McpAuditTransport;
}

/**
 * Writes one append-only audit row. THROWS on failure — does not swallow it
 * — because this IS the accepted-risk mitigation the design names for
 * write-capable tools reading untrusted content: an audit write failure
 * must fail the whole tool call, not silently proceed unaudited. The caller
 * (lib/mcp/tool-wrapper.ts) is responsible for converting that into an
 * error response to the MCP client rather than catching and ignoring it.
 *
 * `supabase` must be the service-role client — the database file deliberately grants the user's own RLS-scoped client SELECT only on this table, no
 * INSERT policy at all (see the migration's own header on why: "an audit
 * log the subject can edit is not an audit log").
 */
export async function writeAuditRow(supabase: SupabaseClient, entry: McpAuditEntry): Promise<void> {
  const { error } = await supabase.from("mcp_audit_log").insert({
    user_id: entry.userId,
    token_id: entry.tokenId,
    tool_name: entry.toolName,
    operation: entry.operation,
    args: entry.args ?? {},
    outcome: entry.outcome,
    result_summary: entry.resultSummary ?? null,
    transport: entry.transport ?? "mcp",
  });
  if (error) {
    throw new Error(`mcp audit write failed (tool=${entry.toolName}, outcome=${entry.outcome}): ${error.message}`);
  }
}
