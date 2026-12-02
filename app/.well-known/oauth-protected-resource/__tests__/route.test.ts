import { describe, expect, it } from "vitest";
import { connectorOnForTests } from "@/lib/mcp/__tests__/connector-env";
import { GET } from "../route";

describe("GET /.well-known/oauth-protected-resource", () => {
  connectorOnForTests();

  it("names the entry address and this server as the one that signs people in", async () => {
    const response = await GET();
    expect(await response.json()).toEqual({
      resource: "https://ulm.example.com/api/mcp",
      authorization_servers: ["https://ulm.example.com"],
      bearer_methods_supported: ["header"],
      scopes_supported: ["read", "write", "jobs"],
    });
  });
});
