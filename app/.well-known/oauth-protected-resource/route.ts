import { NextResponse } from "next/server";
import { publicOrigin } from "@/lib/mcp/public-origin";
import { connectorEnabled, connectorOffResponse } from "@/lib/mcp/enabled";
import { OAUTH_SCOPES } from "@/lib/mcp/tokens";

/**
 * RFC 9728 OAuth 2.0 Protected Resource Metadata: names the connector's entry address (/api/mcp, which comes with the
 * read tools) and the one server that signs people in for it (this one). The entry address answers 404 until that card
 * lands; this document is correct the moment it does. No cookie, no database. "Not found" while the connector is off.
 */
export async function GET() {
  if (!connectorEnabled()) return connectorOffResponse();
  const origin = publicOrigin();
  if (!origin) return connectorOffResponse();
  return NextResponse.json(
    {
      resource: `${origin}/api/mcp`,
      authorization_servers: [origin],
      bearer_methods_supported: ["header"],
      scopes_supported: [...OAUTH_SCOPES],
    },
    { headers: { "cache-control": "public, max-age=3600", "access-control-allow-origin": "*" } },
  );
}

export async function OPTIONS() {
  return new NextResponse(null, { status: 204, headers: { "access-control-allow-origin": "*", "access-control-allow-methods": "GET, OPTIONS" } });
}
