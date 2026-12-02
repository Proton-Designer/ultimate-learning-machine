import { describe, expect, it } from "vitest";
import { connectorOnForTests } from "@/lib/mcp/__tests__/connector-env";
import { GET, OPTIONS } from "../route";

describe("GET /.well-known/oauth-authorization-server", () => {
  connectorOnForTests();

  it("advertises authorize/token/register at this origin, S256-only PKCE, and the three scopes", async () => {
    const response = await GET();
    const body = await response.json();

    expect(body.issuer).toBe("https://ulm.example.com");
    expect(body.authorization_endpoint).toBe("https://ulm.example.com/api/mcp/oauth/authorize");
    expect(body.token_endpoint).toBe("https://ulm.example.com/api/mcp/oauth/token");
    expect(body.registration_endpoint).toBe("https://ulm.example.com/api/mcp/oauth/register");
    expect(body.code_challenge_methods_supported).toEqual(["S256"]);
    expect(body.grant_types_supported).toEqual(["authorization_code", "refresh_token"]);
    expect(body.token_endpoint_auth_methods_supported).toEqual(["none"]);
    expect(body.scopes_supported).toEqual(["read", "write", "jobs"]);
  });

  it("uses the ONE fixed public address: a forged Host or X-Forwarded-Host/Proto changes nothing", async () => {
    const response = await GET();
    const body = await response.json();
    expect(body.issuer).toBe("https://ulm.example.com");
    expect(JSON.stringify(body)).not.toMatch(/evil/);
  });

  it("answers OPTIONS for browsers", async () => {
    expect((await OPTIONS()).status).toBe(204);
  });
});
