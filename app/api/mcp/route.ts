import { createMcpHandler, withMcpAuth } from "mcp-handler";
import { createServiceRoleClient } from "@/lib/supabase/service-role";
import { actAsTokenOwner } from "@/lib/mcp/act-as";
import { connectorEnabled, connectorOffResponse } from "@/lib/mcp/enabled";
import { NO_STORE } from "@/lib/mcp/http-safety";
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

const handler = createMcpHandler(
  (server) => {
    registerAgentTools(server, createServiceRoleClient());
  },
  { serverInfo: { name: "ulm-mcp", version: "0.1.0" }, instructions: AGENT_INSTRUCTIONS },
);

const authedHandler = withMcpAuth(handler, verifyToken, { required: true });

/** Every answer of the entry route (results, errors, the 401) is for one person and one call: never kept by a cache. */
function noStore(response: Response): Response {
  const headers = new Headers(response.headers);
  for (const [name, value] of Object.entries(NO_STORE)) headers.set(name, value);
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}

async function handle(request: Request): Promise<Response> {
  const response = await authedHandler(request);
  if (response.status !== 401) return noStore(response);
  const verdict = await noteAuthFailure(createServiceRoleClient(), request);
  return noStore(verdict.limited ? tooManyAuthFailuresResponse(verdict.retryAfterSeconds) : response);
}

export async function GET(request: Request) {
  if (!connectorEnabled()) return connectorOffResponse();
  return handle(request);
}
export async function POST(request: Request) {
  if (!connectorEnabled()) return connectorOffResponse();
  return handle(request);
}
export async function DELETE(request: Request) {
  if (!connectorEnabled()) return connectorOffResponse();
  return handle(request);
}
