import { describe, expect, it } from "vitest";
import nextConfig from "../../../next.config";
import { CONTENT_SECURITY_POLICY, SECURITY_HEADERS, SECURITY_HEADERS_SOURCE } from "../headers";

const sent = async () => {
  const rules = await nextConfig.headers!();
  return rules;
};

describe("the safety headers", () => {
  it("are exactly these, with these values", () => {
    expect(Object.fromEntries(SECURITY_HEADERS.map((h) => [h.key, h.value]))).toEqual({
      "X-Frame-Options": "DENY",
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "strict-origin-when-cross-origin",
      "Permissions-Policy": "camera=(), microphone=(self), geolocation=()",
      "Content-Security-Policy": "frame-ancestors 'none'; base-uri 'self'; object-src 'none'",
    });
  });

  it("are applied by the app's own config to every path, once, with the same values", async () => {
    const rules = await sent();
    expect(rules).toHaveLength(1);
    expect(rules[0].source).toBe(SECURITY_HEADERS_SOURCE);
    expect(SECURITY_HEADERS_SOURCE).toBe("/:path*");
    expect(rules[0].headers).toEqual(SECURITY_HEADERS);
  });

  it("the microphone is for the app's own pages only (the Speak button); no other site, and no camera or location at all", () => {
    const policy = SECURITY_HEADERS.find((h) => h.key === "Permissions-Policy")!.value;
    const rules = Object.fromEntries(policy.split(",").map((p) => p.trim().split("=")));
    expect(rules).toEqual({ camera: "()", microphone: "(self)", geolocation: "()" });
  });

  it("do not name a header twice", () => {
    const keys = SECURITY_HEADERS.map((h) => h.key.toLowerCase());
    expect(new Set(keys).size).toBe(keys.length);
  });

  it("no framing: both the old header and the policy directive say no", () => {
    expect(SECURITY_HEADERS.find((h) => h.key === "X-Frame-Options")?.value).toBe("DENY");
    expect(CONTENT_SECURITY_POLICY).toContain("frame-ancestors 'none'");
  });

  it("the policy is only the three safe directives: nothing that could block the app's own scripts, styles, images, fonts or calls", () => {
    const directives = CONTENT_SECURITY_POLICY.split(";").map((d) => d.trim().split(/\s+/)[0]).sort();
    expect(directives).toEqual(["base-uri", "frame-ancestors", "object-src"]);
    for (const risky of ["default-src", "script-src", "style-src", "img-src", "connect-src", "font-src", "form-action", "upgrade-insecure-requests"]) {
      expect(CONTENT_SECURITY_POLICY).not.toContain(risky);
    }
  });

  it("the X-Powered-By header is turned off", () => {
    expect(nextConfig.poweredByHeader).toBe(false);
  });

  it("leaves Strict-Transport-Security out on purpose (the hosting service sets it)", () => {
    expect(SECURITY_HEADERS.map((h) => h.key)).not.toContain("Strict-Transport-Security");
  });
});
