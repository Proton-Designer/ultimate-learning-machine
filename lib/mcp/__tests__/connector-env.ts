import { afterEach, beforeEach, vi } from "vitest";
import { CONNECTOR_SETTINGS } from "../enabled";

/** Made-up values for every setting the connector needs. Never real keys. */
export const TEST_CONNECTOR_ENV: Record<string, string> = {
  ULM_CONNECTOR_ENABLED: "true",
  SUPABASE_LEGACY_JWT_SECRET: "made-up-session-secret-for-tests-only-0123456789",
  SUPABASE_SERVICE_ROLE_KEY: "made-up-server-key-for-tests",
  NEXT_PUBLIC_SUPABASE_URL: "https://project.example.test",
  NEXT_PUBLIC_SUPABASE_ANON_KEY: "made-up-public-key-for-tests",
  API_KEY_ENCRYPTION_SECRET: "made-up-app-secret-for-tests-0123456789",
  ULM_PUBLIC_URL: "https://ulm.example.com",
};

/** Turns the connector ON for a test file with made-up values, and puts the settings back after each test. */
export function connectorOnForTests(): void {
  beforeEach(() => {
    for (const [name, value] of Object.entries(TEST_CONNECTOR_ENV)) vi.stubEnv(name, value);
  });
  afterEach(() => {
    vi.unstubAllEnvs();
  });
}

/** Every connector setting emptied: the connector is off. */
export function connectorOffForTests(): void {
  beforeEach(() => {
    for (const name of [...CONNECTOR_SETTINGS, "SUPABASE_SERVICE_ROLE_KEY", "NEXT_PUBLIC_SUPABASE_URL"]) vi.stubEnv(name, "");
  });
  afterEach(() => {
    vi.unstubAllEnvs();
  });
}
