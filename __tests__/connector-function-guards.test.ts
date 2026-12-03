// @vitest-environment node
import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/**
 * Card 14c1b: the database file `20261202000500_connector_function_guards.sql` redefines ten database functions only to put a guard line at the top
 * of each (a connector session is refused). This test reads the database files as text and proves that NOTHING ELSE changed: each new definition,
 * with the guard block taken out, is character for character the old one (header: arguments, return type, language, security mode, search_path;
 * and the whole body). It also proves the file does nothing else (no grant, revoke, alter, drop, table change) and covers exactly the ten functions.
 * The database test (integration-connector/function-guards.itest.ts) checks the owner, the rights and the real behaviour on a local database.
 */
const DIR = "supabase/migrations/";
const read = (f: string) => readFileSync(DIR + f, "utf8");
const FILE_1 = read("20261202000000_ulm_schema.sql");
const FILE_2 = read("20261202000100_key_check_limit.sql");
const NEW = read("20261202000500_connector_function_guards.sql");

const FUNCTIONS: { name: string; old: string }[] = [
  "delete_book",
  "restore_book",
  "complete_session",
  "retry_book_ingestion",
  "unpark_ingestion_for_book",
  "confirm_storage_deleted",
  "cancel_book_agent_work",
  "mark_feedback_note_seen",
  "reader_save_position",
  "consume_key_check",
].map((name) => ({ name, old: name === "consume_key_check" ? FILE_2 : FILE_1 }));

/** The whole definition of one function (from `create function` to its closing `$tag;`), as written in `source`. */
function definition(source: string, name: string, orReplace: boolean): string {
  const start = source.search(new RegExp(`create ${orReplace ? "or replace " : ""}function public\\.${name}\\(`, "i"));
  expect(start, `${name} is defined`).toBeGreaterThanOrEqual(0);
  const tag = /\bas (\$\w*\$)/i.exec(source.slice(start))?.[1];
  expect(tag, `${name} has a body`).toBeTruthy();
  const end = source.indexOf(`\n${tag};`, start);
  expect(end, `${name} body ends`).toBeGreaterThan(start);
  return source.slice(start, end + `\n${tag};`.length);
}

const guardBlock = (name: string) =>
  `  if coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'ulm_connector', '') = 'true' then\n` +
  `    raise exception '${name}: not for connector sessions' using errcode = '42501';\n` +
  `  end if;\n`;

describe("the function guards file changes nothing but the guard line", () => {
  it.each(FUNCTIONS)("$name: the new definition minus the guard block is the old definition, exactly", ({ name, old }) => {
    const before = definition(old, name, false);
    const after = definition(NEW, name, true);
    const marker = "\nbegin\n"; // the guard is the very first thing after the first `begin`
    const at = after.indexOf(marker) + marker.length;
    expect(after.slice(at, at + guardBlock(name).length), `${name}: the guard block is right after begin, with this exact text`).toBe(guardBlock(name));
    const stripped = after.slice(0, at) + after.slice(at + guardBlock(name).length);
    expect(stripped.replace(/^create or replace function/i, "create function")).toBe(before.replace(/^create function/i, "create function"));
  });

  it("each of the ten is guarded once, and only those ten are in the file", () => {
    const created = [...NEW.matchAll(/create or replace function public\.(\w+)\(/gi)].map((m) => m[1]);
    expect(created.sort()).toEqual(FUNCTIONS.map((f) => f.name).sort());
    expect(NEW.match(/not for connector sessions' using errcode = '42501'/g)).toHaveLength(10);
  });

  it("the file does nothing else: no grant, revoke, alter, drop, table, policy, trigger or insert/update/delete outside the function bodies", () => {
    let rest = NEW;
    for (const { name } of FUNCTIONS) rest = rest.replace(definition(NEW, name, true), "");
    const code = rest.replace(/--.*$/gm, "").trim();
    expect(code, "nothing is left outside the ten function definitions").toBe("");
  });

  it("the ten functions are not redefined by any later database file (a later copy would silently lose the guard)", () => {
    const later = readdirSync(DIR).filter((f) => f.endsWith(".sql") && f > "20261202000500_connector_function_guards.sql");
    for (const f of later) {
      for (const { name } of FUNCTIONS) {
        expect(read(f), `${f} must not redefine ${name}`).not.toMatch(new RegExp(`create (or replace )?function public\\.${name}\\(`, "i"));
      }
    }
  });

  it("the older files are unchanged by this card: the five before it still define each function once, without a guard", () => {
    for (const { name, old } of FUNCTIONS) {
      const n = [...old.matchAll(new RegExp(`create function public\\.${name}\\(`, "gi"))].length;
      expect(n, name).toBe(1);
      expect(definition(old, name, false)).not.toMatch(/ulm_connector/);
    }
  });
});
