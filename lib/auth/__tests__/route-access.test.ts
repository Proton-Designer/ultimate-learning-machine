import { describe, expect, it } from "vitest";
import { classifyPath, isApiPath, isSignedOutOnly } from "../route-access";

const OAUTH = [
  "/.well-known/oauth-authorization-server",
  "/.well-known/oauth-protected-resource",
  "/api/mcp/oauth/register",
  "/api/mcp/oauth/token",
  "/api/mcp/oauth/authorize",
  "/api/mcp",
];

describe("classifyPath: private unless listed", () => {
  it.each(["/", "/login", "/signup", "/forgot-password", "/auth/confirm", "/api/self-mastery/ingestion/step", "/api/health", ...OAUTH])("%s is public", (p) => {
    expect(classifyPath(p)).toBe("public");
  });

  it.each([
    "/home",
    "/reset-password",
    "/library",
    "/api",
    "/api/anything",
    "/api/self-mastery/ingestion/step/",
    "/api/self-mastery/ingestion/step/extra",
    "/api/self-mastery/ingestion",
    "/api/health/",
    "/api/health/details",
    "/api/healthz",
    "/API/self-mastery/ingestion/step",
    // the connector's sign-in paths are exact: the entry address and everything near them stay private
    "/api/mcp/",
    "/api/mcp/x",
    "/api/MCP",
    "/api/mcpx",
    "/api/mcp/oauth",
    "/api/mcp/oauth/",
    "/api/mcp/oauth/token/",
    "/api/mcp/oauth/token/x",
    "/api/mcp/oauth/authorize/x",
    "/api/mcp/oauth/Register",
    "/api/mcp/oauth/revoke",
    "/.well-known",
    "/.well-known/",
    "/.well-known/oauth-authorization-server/",
    "/.well-known/oauth-authorization-server/x",
    "/.well-known/oauth-protected-resource.json",
    "/.well-known/openid-configuration",
    "/.well-known/anything",
    "/books/123",
  ])("%s is private", (p) => {
    expect(classifyPath(p)).toBe("private");
  });

  it.each([
    "/LOGIN",
    "/login/",
    "/login/../home",
    "//login",
    "/login%2F",
    "/auth/confirm/extra",
    "/auth/confirmx",
    "/signup.json",
    "",
  ])("lookalike %j is private (exact match only)", (p) => {
    expect(classifyPath(p)).toBe("private");
  });
});

describe("helpers", () => {
  it("knows which public pages a signed-in person is sent away from", () => {
    expect(isSignedOutOnly("/login")).toBe(true);
    expect(isSignedOutOnly("/signup")).toBe(true);
    expect(isSignedOutOnly("/forgot-password")).toBe(true);
    expect(isSignedOutOnly("/")).toBe(false);
    expect(isSignedOutOnly("/auth/confirm")).toBe(false);
  });

  it("recognises API paths only under /api", () => {
    expect(isApiPath("/api")).toBe(true);
    expect(isApiPath("/api/x")).toBe(true);
    expect(isApiPath("/apix")).toBe(false);
    expect(isApiPath("/home")).toBe(false);
  });
});
