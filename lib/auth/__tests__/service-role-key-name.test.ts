import { afterEach, describe, expect, it } from "vitest";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { findServiceRoleKeyNameUses, SERVICE_ROLE_KEY_NAME, SERVICE_ROLE_KEY_NAME_ALLOWED } from "../source-guards";

const ROOT = path.resolve(__dirname, "../../..");

describe("the server key's setting name", () => {
  it("the real repo names it only in lib/supabase/service-role.ts, the example settings file, and tests", () => {
    expect(findServiceRoleKeyNameUses(ROOT)).toEqual([]);
  });

  it("the list of files allowed to name it is exactly these three: adding a fourth is a decision that has to change this test", () => {
    expect([...SERVICE_ROLE_KEY_NAME_ALLOWED].sort()).toEqual([".env.example", "lib/auth/source-guards.ts", "lib/supabase/service-role.ts"]);
  });

  it("the name the guard looks for is the real one (the one module that reads it still holds it)", async () => {
    const { readFileSync } = await import("node:fs");
    expect(readFileSync(path.join(ROOT, "lib/supabase/service-role.ts"), "utf8")).toContain(SERVICE_ROLE_KEY_NAME);
    expect(readFileSync(path.join(ROOT, ".env.example"), "utf8")).toContain(SERVICE_ROLE_KEY_NAME);
  });
});

describe("planted mistakes are caught (in a throwaway folder)", () => {
  const dirs: string[] = [];
  afterEach(() => {
    for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
  });
  function tree(files: Record<string, string>): string {
    const dir = mkdtempSync(path.join(tmpdir(), "key-name-"));
    dirs.push(dir);
    for (const [rel, text] of Object.entries(files)) {
      mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
      writeFileSync(path.join(dir, rel), text);
    }
    return dir;
  }
  const NAME = SERVICE_ROLE_KEY_NAME;
  const ALLOWED = { "lib/supabase/service-role.ts": `process.env.${NAME}`, ".env.example": `${NAME}=\n` };

  it("the allowed files alone are clean", () => {
    expect(findServiceRoleKeyNameUses(tree(ALLOWED))).toEqual([]);
  });

  it("a second reader of the key in app code, a lib file, a component or a route handler is named", () => {
    const dir = tree({
      ...ALLOWED,
      "app/(app)/page.tsx": `const k = process.env.${NAME};`,
      "lib/other/thing.ts": `const k = process.env.${NAME};`,
      "components/x/y.tsx": `// ${NAME} is read here\\n`,
      "app/api/z/route.ts": `export const k = process.env["${NAME}"];`,
    });
    expect(findServiceRoleKeyNameUses(dir)).toEqual(["app/(app)/page.tsx", "app/api/z/route.ts", "components/x/y.tsx", "lib/other/thing.ts"]);
  });

  it("the name in a script, a doc, a config file or a second settings file is named too (not only TypeScript)", () => {
    const dir = tree({
      ...ALLOWED,
      "scripts/run.sh": `export ${NAME}=abc\\n`,
      "README.md": `set ${NAME}\\n`,
      "next.config.mjs": `export default { env: { k: process.env.${NAME} } };`,
      ".env.local.example": `${NAME}=\\n`,
      "supabase/seed.sql": `-- ${NAME}\\n`,
    });
    expect(findServiceRoleKeyNameUses(dir)).toEqual([".env.local.example", "README.md", "next.config.mjs", "scripts/run.sh", "supabase/seed.sql"]);
  });

  it("tests may set it: test files, integration tests and __tests__ folders are not looked at", () => {
    const dir = tree({
      ...ALLOWED,
      "lib/a/__tests__/a.test.ts": `process.env.${NAME} = "x";`,
      "integration/b.itest.ts": `process.env.${NAME} = "x";`,
      "components/c/c.test.tsx": `process.env.${NAME} = "x";`,
      "lib/d/__tests__/helper.ts": `process.env.${NAME} = "x";`,
    });
    expect(findServiceRoleKeyNameUses(dir)).toEqual([]);
  });

  it("a non-test file that only LOOKS like a test is still checked (a name such as testing-tools.ts, or a folder called tests)", () => {
    const dir = tree({ ...ALLOWED, "lib/testing-tools.ts": `process.env.${NAME}`, "tests/real.ts": `process.env.${NAME}` });
    expect(findServiceRoleKeyNameUses(dir)).toEqual(["lib/testing-tools.ts", "tests/real.ts"]);
  });

  it("the allowed files are allowed only at their exact paths: the same file name elsewhere is named", () => {
    const dir = tree({ ...ALLOWED, "lib/other/service-role.ts": `process.env.${NAME}`, "app/.env.example": `${NAME}=\\n`, "docs/.env.example": `${NAME}=\\n` });
    expect(findServiceRoleKeyNameUses(dir)).toEqual(["app/.env.example", "docs/.env.example", "lib/other/service-role.ts"]);
  });

  it("build output, dependencies and notes folders are skipped (they are not source)", () => {
    const dir = tree({ ...ALLOWED, "node_modules/p/i.js": `${NAME}`, ".next/server/a.js": `${NAME}`, ".claude/notes.md": `${NAME}` });
    expect(findServiceRoleKeyNameUses(dir)).toEqual([]);
  });
});
