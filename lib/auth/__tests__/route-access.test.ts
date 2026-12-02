import { describe, expect, it } from "vitest";
import { classifyPath, isApiPath, isSignedOutOnly } from "../route-access";

describe("classifyPath: private unless listed", () => {
  it.each(["/", "/login", "/signup", "/forgot-password", "/auth/confirm", "/api/self-mastery/ingestion/step", "/api/health"])("%s is public", (p) => {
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
