import { afterEach, describe, expect, it, vi } from "vitest";
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { DevShimProvider } from "../llm/dev-shim-provider";
import { GatewayLlmProvider } from "../llm/gateway-provider";
import { resolveIngestionProvider } from "../worker-stages";

/**
 * The development-only AI stand-in (SELF_MASTERY_DEV_PROVIDER_URL) must be impossible to switch on in production, and the variable
 * must be read in exactly one place (lib/ai/dev-provider.ts), which is where the production check lives.
 */
const ROOT = path.resolve(__dirname, "../../../..");

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    if (name === "node_modules" || name === ".next" || name === "__tests__" || name === "e2e" || name === "integration") return [];
    const full = path.join(dir, name);
    return statSync(full).isDirectory() ? sourceFiles(full) : /\.(?:tsx?|mjs|cjs|jsx?)$/.test(name) ? [full] : [];
  });
}

describe("SELF_MASTERY_DEV_PROVIDER_URL is read in one place only", () => {
  it("the scan is not vacuous: it sees the app's sources, and the one legitimate reader reads the variable", () => {
    expect(sourceFiles(ROOT).length).toBeGreaterThan(100);
    expect(readFileSync(path.join(ROOT, "lib", "ai", "dev-provider.ts"), "utf8")).toMatch(/process\.env\.SELF_MASTERY_DEV_PROVIDER_URL/);
  });

  it("no code outside lib/ai/dev-provider.ts reads the variable (comments and tests aside)", () => {
    const readers = sourceFiles(ROOT)
      .filter((f) => !f.endsWith(path.join("lib", "ai", "dev-provider.ts")))
      .filter((f) => {
        const code = readFileSync(f, "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/[^\n]*/g, "$1");
        return /process\.env\.SELF_MASTERY_DEV_PROVIDER_URL|process\.env\[\s*["']SELF_MASTERY_DEV_PROVIDER_URL["']\s*\]|env\.SELF_MASTERY_DEV_PROVIDER_URL/.test(code);
      })
      .map((f) => path.relative(ROOT, f));
    expect(readers).toEqual([]);
  });

  it("the .env.example does not offer the variable (it is for local development only)", () => {
    expect(readFileSync(path.join(ROOT, ".env.example"), "utf8")).not.toMatch(/SELF_MASTERY_DEV_PROVIDER_URL/);
  });
});

describe("the real provider selection ignores the variable in production", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });
  const ctx = { job: { user_id: "11111111-1111-4111-8111-111111111111" }, supabase: {} } as never;

  it("production + the variable set: the person's own AI key route (gateway) is chosen, never the stand-in", () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("SELF_MASTERY_DEV_PROVIDER_URL", "http://localhost:9999");
    expect(DevShimProvider.fromEnv()).toBeNull();
    const provider = resolveIngestionProvider(ctx);
    expect(provider).toBeInstanceOf(GatewayLlmProvider);
    expect(provider).not.toBeInstanceOf(DevShimProvider);
  });

  it("production + the variable set to a real-looking address: still the gateway", () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("SELF_MASTERY_DEV_PROVIDER_URL", "https://api.example.com/v1");
    expect(resolveIngestionProvider(ctx)).toBeInstanceOf(GatewayLlmProvider);
  });

  it("development + the variable set: the stand-in is used (this is what the variable is for)", () => {
    vi.stubEnv("NODE_ENV", "development");
    vi.stubEnv("SELF_MASTERY_DEV_PROVIDER_URL", "http://localhost:9999");
    expect(resolveIngestionProvider(ctx)).toBeInstanceOf(DevShimProvider);
  });

  it("development + the variable unset or empty: the gateway", () => {
    vi.stubEnv("NODE_ENV", "development");
    vi.stubEnv("SELF_MASTERY_DEV_PROVIDER_URL", "");
    expect(resolveIngestionProvider(ctx)).toBeInstanceOf(GatewayLlmProvider);
  });
});
