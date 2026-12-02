import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { CallToolResult } from "@modelcontextprotocol/server";
import { tokenAllowsOperation, touchLastUsed, type McpScope } from "@/lib/mcp/tokens";
import { consumeRateLimit } from "@/lib/mcp/rate-limit";
import { writeAuditRow, type McpAuditOutcome, type McpAuditTransport } from "@/lib/mcp/audit";
import { readMcpAuth, type AuthInfoLike } from "@/lib/mcp/auth-info";
import { ToolInputError, ToolNotFoundError } from "@/lib/mcp/tool-input-error";

/**
 * The operation core. Every agent-facing call composes the same chain here, once: auth read -> scope check -> rate limit -> the
 * operation's own logic (run as the person, with the client made by actAsTokenOwner when the request was authenticated) -> audit
 * write, in that order. The ordering IS the guarantee (see the audit comments below), so no adapter re-derives it. Nothing here signs
 * a session: the signer is imported only by lib/mcp/act-as.ts.
 *
 * The result is typed ({ok:false, code, status, message}) so a transport with status codes could use it; the MCP adapter
 * (lib/mcp/tool-wrapper.ts) maps it back: success returns the tool's own `CallToolResult` untouched (`toolResult`), and each failure's
 * `message` is the text the tool wrapper always returned.
 */

/** Which adapter made the call. Read by the audit log's `transport` column : every audit row this core writes records it. */
export type AgentTransport = McpAuditTransport;

/** One tool's result plus a short audit line — the shape every tool function returns. Re-exported by tool-wrapper.ts as `RunMcpToolOutcome`. */
export interface ToolOutcome {
  result: CallToolResult;
  /** One short line for mcp_audit_log.result_summary — e.g. "returned 3 tasks". Never the full payload; that already exists in `result`/`args`. */
  summary: string;
}

/**
 * An already-resolved operation: which tool, the audit `operation` string
 * (e.g. "self_mastery.book.read", computed from args BEFORE dispatch so an
 * args-only failure still logs what was attempted), the scope it needs,
 * the raw args (audited verbatim), and the function that runs it.
 */
export interface OperationSpec {
  toolName: string;
  operation: string;
  requiredScope: McpScope;
  args: unknown;
  // Untyped client on purpose: a registry-driven dispatcher's table name is
  // a runtime string, which the generated `Database` union can't type.
  run: (userClient: SupabaseClient, userId: string, caller: { tokenId: string }) => Promise<ToolOutcome>;
}

/** The most of an expected error's text that goes into the audit record. */
export const AUDIT_EXPECTED_ERROR_CHARS = 200;
/** What the audit record says for an error nobody expected (the text itself is never kept). */
export const UNEXPECTED_ERROR_SUMMARY = "unexpected_error";

const RATE_LIMIT_AUDIT_WINDOW_MS = 60_000;
const MAX_TRACKED_TOKENS = 1000;
const lastRateLimitAudit = new Map<string, number>();
/** True for the first rate-limit denial of a token in each minute (this server's memory; a restart or another instance may write one more). */
export function shouldAuditRateLimitDenial(tokenId: string, now: number = Date.now()): boolean {
  const last = lastRateLimitAudit.get(tokenId);
  if (last !== undefined && now - last < RATE_LIMIT_AUDIT_WINDOW_MS) return false;
  if (lastRateLimitAudit.size >= MAX_TRACKED_TOKENS) lastRateLimitAudit.clear();
  lastRateLimitAudit.set(tokenId, now);
  return true;
}
export function __resetRateLimitAuditForTests(): void {
  lastRateLimitAudit.clear();
}

export type OperationErrorCode = "unauthenticated" | "insufficient_scope" | "rate_limited" | "invalid_input" | "not_found" | "audit_failed" | "internal";

export const OPERATION_ERROR_STATUS: Record<OperationErrorCode, number> = {
  unauthenticated: 401,
  insufficient_scope: 403,
  rate_limited: 429,
  invalid_input: 400,
  not_found: 404,
  audit_failed: 503,
  internal: 500,
};

export interface OperationSuccess {
  ok: true;
  /** The tool's `structuredContent`, or null when it returned none. */
  data: unknown;
  /** The tool's text content (text blocks joined with newlines). */
  text: string;
  summary: string;
  /** The tool's own result object, untouched — what the MCP adapter returns. */
  toolResult: CallToolResult;
}

export interface OperationFailure {
  ok: false;
  code: OperationErrorCode;
  status: number;
  /** Always safe to show the caller: static text, or a ToolInputError's own message. Never a raw internal error. */
  message: string;
  /** Only on `rate_limited`: seconds until the window resets (REST sends it as Retry-After; the MCP text says it). */
  retryAfterSeconds?: number;
}

export type OperationResult = OperationSuccess | OperationFailure;

export const GENERIC_TOOL_ERROR_MESSAGE = "Something went wrong running that tool.";
export const AUDIT_FAILED_MESSAGE = "That may have worked, but it couldn't be recorded, so it's being reported as failed. Try again.";

function failure(code: OperationErrorCode, message: string): OperationFailure {
  return { ok: false, code, status: OPERATION_ERROR_STATUS[code], message };
}

/** Never throws (it runs inside the tool try-block, so a throw here would turn a real success into an audited error). */
function textOfResult(result: CallToolResult): string {
  if (!Array.isArray(result.content)) return "";
  return result.content
    .filter((block): block is Extract<CallToolResult["content"][number], { type: "text" }> => block.type === "text")
    .map((block) => block.text)
    .join("\n");
}

export async function executeOperation(
  serviceClient: SupabaseClient,
  authInfo: AuthInfoLike | undefined,
  op: OperationSpec,
  // Recorded on every audit row below (mcp_audit_log.transport).
  transport: AgentTransport,
): Promise<OperationResult> {
  const { toolName, operation, requiredScope, args } = op;
  const auth = readMcpAuth(authInfo);
  if (!auth) {
    // The transport's own auth layer (withMcpAuth for MCP) is supposed to
    // reject an unauthenticated call before any operation runs at all.
    // Reaching here with nothing to read is that guarantee failing, not a
    // normal permission denial -- and there is no userId to attribute an
    // audit row to (the column is NOT NULL), so none is written.
    return failure("unauthenticated", "Not authenticated.");
  }

  // A denial's own audit write is awaited and NOT caught: if it fails, this
  // rejects, exactly as runMcpTool always has.
  const deny = async (code: "insufficient_scope" | "rate_limited", message: string, retryAfterSeconds?: number): Promise<OperationFailure> => {
    // A looping app past its rate limit must not be able to fill the audit table: one "denied" row per token per window.
    if (code !== "rate_limited" || shouldAuditRateLimitDenial(auth.tokenId)) {
      await writeAuditRow(serviceClient, {
        userId: auth.userId,
        tokenId: auth.tokenId,
        toolName,
        operation,
        args,
        outcome: "denied",
        resultSummary: message,
        transport,
      });
    }
    void touchLastUsed(serviceClient, auth.tokenId).catch(() => {});
    const denied = failure(code, message);
    return retryAfterSeconds !== undefined ? { ...denied, retryAfterSeconds } : denied;
  };

  if (!tokenAllowsOperation(auth.scopes, requiredScope, operation)) {
    return deny("insufficient_scope", `This token doesn't have "${requiredScope}" permission.`);
  }

  // One atomic database call: a limit per token AND per user, all or nothing, and a denial consumes nothing.
  const rateLimit = await consumeRateLimit(serviceClient, {
    tokenId: auth.tokenId,
    userId: auth.userId,
    lane: "interactive",
  });
  if (!rateLimit.ok) {
    return deny("rate_limited", rateLimit.message ?? "Rate limited.", rateLimit.retryAfterSeconds);
  }

  let outcome: McpAuditOutcome = "ok";
  let resultSummary = "";
  let result: OperationResult;
  try {
    // the person's own client was made by actAsTokenOwner (verify, active, sign) when the request was authenticated; nothing signs here
    const { result: toolResult, summary } = await op.run(auth.client, auth.userId, { tokenId: auth.tokenId });
    resultSummary = summary;
    result = { ok: true, data: toolResult.structuredContent ?? null, text: textOfResult(toolResult), summary, toolResult };
  } catch (e) {
    outcome = "error";
    // An expected error (a bad argument, nothing found) was written by this code and is safe to keep, bounded. Anything else (a database
    // error, a bug) can repeat values from the call, so only a fixed short code goes into the audit record.
    const expected = e instanceof ToolInputError || e instanceof ToolNotFoundError;
    resultSummary = expected ? (e as Error).message.slice(0, AUDIT_EXPECTED_ERROR_CHARS) : UNEXPECTED_ERROR_SUMMARY;
    // ToolInputError (lib/mcp/tool-input-error.ts) is the ONE exception to
    // the generic message — its message is written to be safe to hand back
    // verbatim (see that class's own doc comment on exactly what it may and
    // may not contain). ToolNotFoundError is its subclass, split out only
    // for the status code. Every other thrown value — a bare Error, a
    // Postgres error, anything else — stays behind the generic text.
    if (e instanceof ToolNotFoundError) result = failure("not_found", e.message);
    else if (e instanceof ToolInputError) result = failure("invalid_input", e.message);
    else result = failure("internal", GENERIC_TOOL_ERROR_MESSAGE);
  }

  // AUDIT WRITTEN BEFORE THE OPERATION RETURNS, unconditionally, for both the
  // ok and error paths above -- not an afterthought bolted on after `return`.
  // A process death between "wrote the row" and "sent the response" still
  // leaves the record; a process death between "ran the tool" and "wrote
  // the row" is exactly the gap this ordering closes, by making the write
  // happen first and awaiting it.
  //
  // A FAILURE OF THE AUDIT WRITE ITSELF overrides an otherwise-successful
  // result into an error response -- deliberately, even though the
  // underlying action may genuinely have already succeeded. The guardrail
  // this connector's accepted-risk tradeoff depends on is "every call is
  // audited"; a result we cannot confirm was recorded cannot be reported as
  // a clean success without quietly giving that guarantee up the one time
  // it would have mattered.
  try {
    await writeAuditRow(serviceClient, { userId: auth.userId, tokenId: auth.tokenId, toolName, operation, args, outcome, resultSummary, transport });
  } catch {
    return failure("audit_failed", AUDIT_FAILED_MESSAGE);
  }

  void touchLastUsed(serviceClient, auth.tokenId).catch(() => {}); // best-effort; never blocks or fails the call

  return result;
}
