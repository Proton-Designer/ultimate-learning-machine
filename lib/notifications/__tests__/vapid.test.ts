import { describe, expect, it } from "vitest";
import { getVapidConfig, isPushConfigured } from "../vapid";

const PUB = "B".repeat(87);
const PRIV = "p".repeat(43);
const env = { NEXT_PUBLIC_VAPID_PUBLIC_KEY: PUB, VAPID_PRIVATE_KEY: PRIV, VAPID_SUBJECT: "mailto:me@example.com" };

describe("getVapidConfig", () => {
  it("reads the three settings names", () => {
    expect(getVapidConfig(env)).toEqual({ publicKey: PUB, privateKey: PRIV, subject: "mailto:me@example.com" });
    expect(isPushConfigured(env)).toBe(true);
  });
  it("an https subject is fine too", () => expect(getVapidConfig({ ...env, VAPID_SUBJECT: "https://ulm.example.com" })).not.toBeNull());
  it.each(["NEXT_PUBLIC_VAPID_PUBLIC_KEY", "VAPID_PRIVATE_KEY", "VAPID_SUBJECT"])("missing %s means not set up", (name) => {
    expect(getVapidConfig({ ...env, [name]: undefined })).toBeNull();
    expect(getVapidConfig({ ...env, [name]: "" })).toBeNull();
    expect(getVapidConfig({ ...env, [name]: "   " })).toBeNull();
    expect(isPushConfigured({ ...env, [name]: undefined })).toBe(false);
  });
  it("keys that do not look like keys, and a subject that is neither mailto: nor https:, mean not set up", () => {
    expect(getVapidConfig({ ...env, NEXT_PUBLIC_VAPID_PUBLIC_KEY: "short" })).toBeNull();
    expect(getVapidConfig({ ...env, VAPID_PRIVATE_KEY: "has spaces in it and is long enough to pass length" })).toBeNull();
    expect(getVapidConfig({ ...env, VAPID_SUBJECT: "http://insecure.example.com" })).toBeNull();
    expect(getVapidConfig({ ...env, VAPID_SUBJECT: "just words" })).toBeNull();
  });
  it("nothing in the process settings: not set up", () => expect(getVapidConfig({})).toBeNull());
});
