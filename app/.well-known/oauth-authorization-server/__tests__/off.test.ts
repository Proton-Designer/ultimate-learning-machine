import { describe, expect, it } from "vitest";
import { connectorOffForTests } from "@/lib/mcp/__tests__/connector-env";
import { GET } from "../route";
import { GET as GET_RESOURCE } from "../../oauth-protected-resource/route";

describe("the discovery documents while the connector is off", () => {
  connectorOffForTests();

  it("the server document says not found, with no detail", async () => {
    const response = await GET();
    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({ error: "not_found" });
  });

  it("the resource document says not found, with no detail", async () => {
    const response = await GET_RESOURCE();
    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({ error: "not_found" });
  });
});

describe("the discovery documents with a wrong public address", () => {
  it.each(["", "http://ulm.example.com", "https://ulm.example.com/path", "javascript:1"])("a public address of %j makes both documents answer not found", async (url) => {
    const { TEST_CONNECTOR_ENV } = await import("@/lib/mcp/__tests__/connector-env");
    const { vi } = await import("vitest");
    for (const [k, v] of Object.entries(TEST_CONNECTOR_ENV)) vi.stubEnv(k, v);
    vi.stubEnv("ULM_PUBLIC_URL", url);
    try {
      expect((await GET()).status).toBe(404);
      expect((await GET_RESOURCE()).status).toBe(404);
    } finally {
      vi.unstubAllEnvs();
    }
  });
});
