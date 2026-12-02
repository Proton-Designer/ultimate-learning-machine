import { describe, expect, it } from "vitest";
import { publicOrigin } from "../public-origin";

const at = (ULM_PUBLIC_URL: string | undefined, extra: Record<string, string> = {}) => publicOrigin({ ULM_PUBLIC_URL, ...extra });

describe("publicOrigin: one fixed setting", () => {
  it("is the https address from the setting", () => {
    expect(at("https://ulm.example.com")).toBe("https://ulm.example.com");
  });
  it("accepts a trailing slash and normalises case and the default port", () => {
    expect(at("https://ULM.example.com/")).toBe("https://ulm.example.com");
    expect(at("https://ulm.example.com:443")).toBe("https://ulm.example.com");
  });
  it("keeps a real port", () => {
    expect(at("https://ulm.example.com:8443")).toBe("https://ulm.example.com:8443");
  });
  it.each([undefined, "", "   "])("is null when the setting is missing or empty: %j", (v) => {
    expect(at(v)).toBeNull();
  });
  it.each([
    "ulm.example.com",
    "//ulm.example.com",
    "ftp://ulm.example.com",
    "javascript:alert(1)",
    "http://ulm.example.com",
    "https://user:pw@ulm.example.com",
    "https://ulm.example.com/app",
    "https://ulm.example.com/?x=1",
    "https://ulm.example.com/#frag",
    "https://",
    "not a url",
  ])("is null for a wrong address: %j", (v) => {
    expect(at(v)).toBeNull();
  });
  it.each(["http://localhost:3000", "http://127.0.0.1:3000", "http://[::1]:3000"])("allows loopback http outside production: %s", (v) => {
    expect(at(v, { NODE_ENV: "development" })).not.toBeNull();
    expect(at(v, { NODE_ENV: "test" })).not.toBeNull();
  });
  it.each(["http://localhost:3000", "http://127.0.0.1:3000", "http://[::1]:3000"])("refuses loopback http in production: %s", (v) => {
    expect(at(v, { NODE_ENV: "production" })).toBeNull();
  });
  it("refuses a plain-http address that only looks like loopback", () => {
    expect(at("http://localhost.evil.test", { NODE_ENV: "development" })).toBeNull();
    expect(at("http://127.0.0.1.evil.test", { NODE_ENV: "development" })).toBeNull();
  });
  it("never reads a request: forged Host and X-Forwarded-* are not even inputs", () => {
    expect(publicOrigin.length).toBeLessThanOrEqual(1);
  });
});
