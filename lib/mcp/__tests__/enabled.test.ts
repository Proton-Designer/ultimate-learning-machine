import { describe, expect, it } from "vitest";
import { CONNECTOR_SETTINGS, connectorEnabled, connectorOffResponse } from "../enabled";
import { TEST_CONNECTOR_ENV } from "./connector-env";

describe("connectorEnabled", () => {
  it("is on only when switched on and every setting is present", () => {
    expect(connectorEnabled(TEST_CONNECTOR_ENV)).toBe(true);
  });
  it.each(Object.keys(TEST_CONNECTOR_ENV))("is off when %s is missing", (name) => {
    const env = { ...TEST_CONNECTOR_ENV };
    delete env[name];
    expect(connectorEnabled(env)).toBe(false);
  });
  it.each(Object.keys(TEST_CONNECTOR_ENV))("is off when %s is empty or only spaces", (name) => {
    expect(connectorEnabled({ ...TEST_CONNECTOR_ENV, [name]: "" })).toBe(false);
    expect(connectorEnabled({ ...TEST_CONNECTOR_ENV, [name]: "   " })).toBe(false);
  });
  it.each(["True", "TRUE", "1", "yes", "on", "false", "truee", " tru"])("the switch must be exactly the word true: %j is off", (v) => {
    expect(connectorEnabled({ ...TEST_CONNECTOR_ENV, ULM_CONNECTOR_ENABLED: v })).toBe(false);
  });
  it("having every key but not the switch is off (the keys alone never turn it on)", () => {
    const env = { ...TEST_CONNECTOR_ENV };
    delete env.ULM_CONNECTOR_ENABLED;
    expect(connectorEnabled(env)).toBe(false);
  });
  it("a wrong public address counts as missing", () => {
    expect(connectorEnabled({ ...TEST_CONNECTOR_ENV, ULM_PUBLIC_URL: "http://ulm.example.com" })).toBe(false);
    expect(connectorEnabled({ ...TEST_CONNECTOR_ENV, ULM_PUBLIC_URL: "https://ulm.example.com/app" })).toBe(false);
  });
  it("lists its own settings by name (the server key and project address are asked through serviceRoleConfigured)", () => {
    expect([...CONNECTOR_SETTINGS].sort()).toEqual(["API_KEY_ENCRYPTION_SECRET", "NEXT_PUBLIC_SUPABASE_ANON_KEY", "SUPABASE_LEGACY_JWT_SECRET", "ULM_CONNECTOR_ENABLED", "ULM_PUBLIC_URL"]);
  });
  it("the off answer is a plain 404 with no detail", async () => {
    const response = connectorOffResponse();
    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({ error: "not_found" });
  });
});
