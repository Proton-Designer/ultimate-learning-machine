import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { cutWhole, storable } from "@/lib/self-mastery/storable-text";

export type McpAuditOutcome = "ok" | "error" | "denied";

/** Which door the call came through (the table's CHECK). Same union as lib/agent-api/execute.ts's AgentTransport. */
export type McpAuditTransport = "mcp" | "rest" | "scheduler";

export interface McpAuditEntry {
  userId: string;
  /** Null only for a call that somehow reached here with no resolvable token — should not happen past verifyAccessToken, kept nullable to match the column (a deleted token leaves its audit rows with no token id). */
  tokenId: string | null;
  /** The literal MCP tool name ("read", "list_capabilities", ...). */
  toolName: string;
  /**
   * The RESOLVED operation, e.g. "self_mastery.book.read",
   * never just `toolName`: under the generic-tool design every call's `tool_name` would read "read" or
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
  /** Which door: mcp (/api/mcp). Omitted = "mcp", matching the column default. */
  transport?: McpAuditTransport;
}

/** A long text in a call's arguments is never kept: only that it was there, and how long. */
export const AUDIT_MAX_STRING_CHARS = 120;
/** The most the arguments of one audit row may take once written as JSON; past it only the top-level names are kept. */
export const AUDIT_MAX_ARGS_BYTES = 4000;

function boundValue(value: unknown, depth: number): unknown {
  if (typeof value === "string") return value.length > AUDIT_MAX_STRING_CHARS ? `<long text, ${value.length} characters>` : storable(value);
  if (value === null || typeof value !== "object") return value;
  if (depth >= 4) return "<deeper than 4 levels>";
  if (Array.isArray(value)) return value.slice(0, 50).map((v) => boundValue(v, depth + 1));
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>).slice(0, 50)) out[cutWhole(storable(k), 80)] = boundValue(v, depth + 1);
  return out;
}

/**
 * What goes into the audit row's args column: the call's arguments with every long text replaced by its length (a book's text or a
 * private note never lands in the log) and the whole thing capped. The audit log is for "what was tried", not a second copy of the
 * person's content.
 */
export function boundAuditArgs(args: unknown): unknown {
  const bounded = boundValue(args ?? {}, 0);
  const json = JSON.stringify(bounded) ?? "{}";
  if (json.length <= AUDIT_MAX_ARGS_BYTES) return bounded;
  const keys = bounded !== null && typeof bounded === "object" && !Array.isArray(bounded) ? Object.keys(bounded as object).slice(0, 50) : [];
  return { truncated: true, bytes: json.length, keys };
}

/**
 * Writes one append-only audit row. THROWS on failure — does not swallow it
 * — because this IS the safeguard for write-capable tools that read
 * untrusted content (a connector the person did not fully watch): an audit write failure
 * must fail the whole tool call, not silently proceed unaudited. The caller
 * (lib/mcp/tool-wrapper.ts) is responsible for converting that into an
 * error response to the MCP client rather than catching and ignoring it.
 *
 * `supabase` must be the service-role client: the first database file
 * grants a person's own session SELECT only on this table, no INSERT policy
 * at all ("an audit log the subject can edit is not an audit log").
 */
export async function writeAuditRow(supabase: SupabaseClient, entry: McpAuditEntry): Promise<void> {
  const { error } = await supabase.from("mcp_audit_log").insert({
    user_id: entry.userId,
    token_id: entry.tokenId,
    tool_name: entry.toolName,
    // the caller's own words: a row that could not be written would fail the whole call
    operation: storable(entry.operation),
    args: boundAuditArgs(entry.args),
    outcome: entry.outcome,
    result_summary: entry.resultSummary == null ? null : storable(entry.resultSummary),
    transport: entry.transport ?? "mcp",
  });
  if (error) {
    throw new Error(`mcp audit write failed (tool=${entry.toolName}, outcome=${entry.outcome}): ${error.message}`);
  }
}
