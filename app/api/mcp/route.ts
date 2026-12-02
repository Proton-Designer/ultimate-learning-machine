import { createMcpHandler, withMcpAuth } from "mcp-handler";
import { createServiceRoleClient } from "@/lib/supabase/service-role";
import { actAsTokenOwner } from "@/lib/mcp/act-as";
import { connectorEnabled, connectorOffResponse } from "@/lib/mcp/enabled";
import { BODY_LIMIT_MCP, NO_STORE, readLimitedText } from "@/lib/mcp/http-safety";
import { publicOrigin } from "@/lib/mcp/public-origin";
import { noteAuthFailure, tooManyAuthFailuresResponse } from "@/lib/mcp/auth-failure-limit";
import { AGENT_INSTRUCTIONS } from "@/lib/agent-api/instructions";
import { registerAgentTools } from "@/lib/agent-api/register-tools";

/**
 * The connector's entry address: an outside AI app talks to it with a bearer token it got from the sign-in part (14a). Not a
 * browser route, so it has no cookie session; its wall is the token: every request is verified, the person checked active, and
 * only then a short signed session made for THAT person (lib/mcp/act-as.ts: the one path), so the database's row rules apply.
 * Off (a plain 404) unless the connector is switched on (lib/mcp/enabled.ts). A refused request counts one failed try per
 * caller address; past the limit it answers 429 (lib/mcp/auth-failure-limit.ts).
 */
async function verifyToken(_req: Request, bearerToken?: string) {
  if (!bearerToken) return undefined;
  const acting = await actAsTokenOwner(createServiceRoleClient(), bearerToken);
  if (!acting) return undefined;
  return {
    token: bearerToken,
    clientId: acting.tokenId,
    scopes: acting.scopes,
    extra: { userId: acting.userId, tokenId: acting.tokenId, client: acting.client },
  };
}

const baseHandler = createMcpHandler(
  (server) => {
    registerAgentTools(server, createServiceRoleClient());
  },
  { serverInfo: { name: "ulm-mcp", version: "0.1.0" }, instructions: AGENT_INSTRUCTIONS },
);

/**
 * The size limit, BEFORE the MCP library parses anything (it parses a clone of the whole body): a declared length over the limit is
 * refused without reading, an undeclared or false length is cut off while reading. What the library then gets is a request whose body is
 * the text already read, so normal calls work as before.
 */
async function limitedHandler(request: Request): Promise<Response> {
  if (request.method !== "POST") return baseHandler(request);
  const text = await readLimitedText(request, BODY_LIMIT_MCP);
  if (text === null) return Response.json({ jsonrpc: "2.0", error: { code: -32600, message: "Request body is too large." }, id: null }, { status: 413 });
  const headers = new Headers(request.headers);
  headers.delete("content-length");
  const forwarded = new Request(request.url, { method: request.method, headers, body: text });
  // the library's auth wrapper attaches the verified token's info to the request; the rebuilt request must carry it on
  (forwarded as Request & { auth?: unknown }).auth = (request as Request & { auth?: unknown }).auth;
  return baseHandler(forwarded);
}

/** Every answer of the entry route (results, errors, the 401) is for one person and one call: never kept by a cache. */
function noStore(response: Response): Response {
  const headers = new Headers(response.headers);
  for (const [name, value] of Object.entries(NO_STORE)) headers.set(name, value);
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}

/** True when the request carried a bearer token (a request with none is how an AI app normally starts: it is not a failed try). */
function carriedToken(request: Request): boolean {
  return /^bearer\s+\S+/i.test(request.headers.get("authorization") ?? "");
}

async function handle(request: Request): Promise<Response> {
  // The sign-in address the library puts in its 401 is the app's ONE fixed public address (ULM_PUBLIC_URL), read now, per request:
  // never the request's Host / X-Forwarded-Host / X-Forwarded-Proto, which whoever sends the request can set.
  const origin = publicOrigin();
  if (!origin) return connectorOffResponse();
  const authedHandler = withMcpAuth(limitedHandler, verifyToken, { required: true, resourceUrl: origin });
  const response = await authedHandler(request);
  if (response.status !== 401) return noStore(response);
  if (!carriedToken(request)) return noStore(response);
  const verdict = await noteAuthFailure(createServiceRoleClient(), request);
  return noStore(verdict.limited ? tooManyAuthFailuresResponse(verdict.retryAfterSeconds) : response);
}

/** This server answers each call on its own (no stream is kept open, nothing is pushed to the app), so GET and DELETE have nothing to do. */
function methodNotAllowed(): Response {
  return new Response(JSON.stringify({ error: "method_not_allowed", error_description: "Use POST." }), {
    status: 405,
    headers: { "content-type": "application/json", allow: "POST", ...NO_STORE },
  });
}

export async function GET() {
  if (!connectorEnabled()) return connectorOffResponse();
  return methodNotAllowed();
}
export async function POST(request: Request) {
  if (!connectorEnabled()) return connectorOffResponse();
  return handle(request);
}
export async function DELETE() {
  if (!connectorEnabled()) return connectorOffResponse();
  return methodNotAllowed();
}
