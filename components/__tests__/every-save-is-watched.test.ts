import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

// P8: no save may be left waiting for ever, and none may fail without saying why. Every screen (client component) that calls a server
// action does it through runSave (lib/client/run-save.ts), which ends a call that gets no answer, tells a person who was signed out, and
// says "may not have been saved". This test fails the moment a new screen calls an action directly.

const root = path.resolve(__dirname, "../..");

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    if (name === "node_modules" || name === ".next" || name === "__tests__") continue;
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) walk(full, out);
    else if (/\.tsx?$/.test(name)) out.push(full);
  }
  return out;
}

const ACTION_IMPORT = /from\s+["'](?:@\/app\/\(app\)\/[^"']*-actions|@\/app\/\(app\)\/actions|\.\.?\/[^"']*-actions)["']/;

const clientFiles = [...walk(path.join(root, "components")), ...walk(path.join(root, "app"))].filter((f) => /^\s*["']use client["']/.test(readFileSync(f, "utf8").trimStart()));
const callers = clientFiles.filter((f) => ACTION_IMPORT.test(readFileSync(f, "utf8")));

describe("every screen that calls a server action watches the call", () => {
  it("finds the screens (so this test cannot pass by finding nothing)", () => {
    expect(callers.length).toBeGreaterThanOrEqual(15);
  });

  it.each(callers.map((f) => [path.relative(root, f), f]))("%s goes through runSave", (_name, file) => {
    expect(readFileSync(file, "utf8")).toMatch(/from\s+["']@\/lib\/client\/run-save["']/);
  });

  it("the watcher itself has the long and the short limit, and uploads can switch it off", () => {
    const src = readFileSync(path.join(root, "lib/client/run-save.ts"), "utf8");
    expect(src).toMatch(/SAVE_TIMEOUT_MS\s*=\s*25_000/);
    expect(src).toMatch(/SLOW_SAVE_TIMEOUT_MS\s*=\s*90_000/);
    expect(src).toMatch(/timeoutMs\?: number \| null/);
  });
});
