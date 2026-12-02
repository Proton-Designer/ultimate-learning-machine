import { NextResponse } from "next/server";
import { publicOrigin } from "@/lib/mcp/public-origin";
import { connectorEnabled, connectorOffResponse } from "@/lib/mcp/enabled";
import { OAUTH_SCOPES } from "@/lib/mcp/tokens";

/**
 * RFC 8414 OAuth 2.0 Authorization Server Metadata: the discovery document an AI app fetches to learn this server's
 * authorize, token and register addresses. No cookie, no database: it describes the server's fixed abilities, not a person.
 * Answers "not found" while the connector is off (lib/mcp/enabled.ts).
 */
export async function GET() {
  if (!connectorEnabled()) return connectorOffResponse();
  const origin = publicOrigin();
  if (!origin) return connectorOffResponse();

  return NextResponse.json(
    {
      issuer: origin,
      authorization_endpoint: `${origin}/api/mcp/oauth/authorize`,
      token_endpoint: `${origin}/api/mcp/oauth/token`,
      registration_endpoint: `${origin}/api/mcp/oauth/register`,
      response_types_supported: ["code"],
      grant_types_supported: ["authorization_code", "refresh_token"],
      code_challenge_methods_supported: ["S256"],
      token_endpoint_auth_methods_supported: ["none"],
      scopes_supported: [...OAUTH_SCOPES],
    },
    { headers: { "cache-control": "public, max-age=3600", "access-control-allow-origin": "*" } },
  );
}

export async function OPTIONS() {
  return new NextResponse(null, { status: 204, headers: { "access-control-allow-origin": "*", "access-control-allow-methods": "GET, OPTIONS" } });
}
