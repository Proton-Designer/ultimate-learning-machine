import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

// P8: no save may be left waiting for ever, and none may fail without saying why. Every screen (client component) that calls a server
// action does it INSIDE runSave (lib/client/run-save.ts), which ends a call that gets no answer, tells a person who was signed out, and
// says "may not have been saved". This test fails the moment a screen calls an action outside it (15d point 8: it looks at every call,
// not only at the import line).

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

const ACTION_MODULE = /^(?:@\/app\/\(app\)\/[^"']*-actions|@\/app\/\(app\)\/actions|\.\.?\/[^"']*-actions)$/;
/** Names whose argument list runs its call inside runSave: runSave itself, and the two local helpers that call it (api-key-settings `attempt`, notification-settings `settle`). */
const WATCHERS = new Set(["runSave", "settle", "attempt"]);

/**
 * Calls that are NOT watched, on purpose: display-only reads that run in the background, never block a button and already swallow their own
 * failure (a `.catch` or `.then` right at the call). Each entry is "file :: action". A stale entry (the call is gone) fails this test too.
 */
const BACKGROUND_READS = new Set([
  "components/self-mastery/session/retrieval-session-overlay.tsx :: getAnswerFeedback",
  "components/self-mastery/session/retrieval-session-overlay.tsx :: getCardFeedbackState",
  "components/self-mastery/session/retrieval-session-overlay.tsx :: markCardFeedbackSeen",
  "components/self-mastery/session/retrieval-session-overlay.tsx :: revalidateAfterReview",
  "components/reader/reader-loader.tsx :: getReadingStats",
  "components/self-mastery/teach-back-panel.tsx :: getLessonFeedbackState",
  "components/self-mastery/teach-back-panel.tsx :: markLessonFeedbackSeen",
  "components/upload/upload-book-dialog.tsx :: getBookProcessingRoute",
]);

interface Call {
  file: string;
  name: string;
  index: number;
  watched: boolean;
}

function importedActions(src: string): string[] {
  const names: string[] = [];
  for (const m of src.matchAll(/import\s+(?:type\s+)?\{([^}]*)\}\s+from\s+["']([^"']+)["']/g)) {
    if (!ACTION_MODULE.test(m[2])) continue;
    for (const part of m[1].split(",")) {
      const t = part.trim();
      if (!t || t.startsWith("type ")) continue;
      names.push((t.split(/\s+as\s+/)[1] ?? t).trim());
    }
  }
  return names;
}

/** Is the "(" at `open` inside the argument list of a watcher call? Walks outwards over the enclosing parentheses. */
function insideWatcher(src: string, open: number): boolean {
  let depth = 0;
  for (let j = open - 1; j >= 0; j--) {
    const ch = src[j];
    if (ch === ")") depth++;
    else if (ch === "(") {
      if (depth > 0) depth--;
      else {
        const before = src.slice(Math.max(0, j - 40), j).trimEnd();
        const id = /([A-Za-z_$][\w$]*)$/.exec(before)?.[1];
        if (id && WATCHERS.has(id)) return true;
      }
    }
  }
  return false;
}

export function callsOf(file: string, src: string): Call[] {
  const out: Call[] = [];
  for (const name of importedActions(src)) {
    for (const m of src.matchAll(new RegExp(`(?<![\\w$.])${name}\\s*\\(`, "g"))) {
      const open = m.index! + m[0].length - 1;
      const lineStart = src.lastIndexOf("\n", m.index!) + 1;
      if (/^\s*(import|export)\b/.test(src.slice(lineStart, m.index))) continue;
      out.push({ file, name, index: m.index!, watched: insideWatcher(src, open) });
    }
  }
  return out;
}

const clientFiles = [...walk(path.join(root, "components")), ...walk(path.join(root, "app"))].filter((f) => /^\s*["']use client["']/.test(readFileSync(f, "utf8").trimStart()));
const callers = clientFiles.filter((f) => importedActions(readFileSync(f, "utf8")).length > 0);
const rel = (f: string) => path.relative(root, f);

describe("every screen that calls a server action watches the call", () => {
  it("finds the screens (so this test cannot pass by finding nothing)", () => {
    expect(callers.length).toBeGreaterThanOrEqual(15);
  });

  it.each(callers.map((f) => [rel(f), f]))("%s imports runSave", (_name, file) => {
    expect(readFileSync(file, "utf8")).toMatch(/from\s+["']@\/lib\/client\/run-save["']/);
  });

  it.each(callers.map((f) => [rel(f), f]))("%s: every call of an action is inside runSave (or is a listed background read)", (_name, file) => {
    const src = readFileSync(file, "utf8");
    const loose = callsOf(rel(file), src).filter((c) => !c.watched && !BACKGROUND_READS.has(`${c.file} :: ${c.name}`));
    expect(loose.map((c) => `${c.name} at ${src.slice(0, c.index).split("\n").length}`)).toEqual([]);
  });

  it("every listed background read still exists (no stale entries)", () => {
    const seen = new Set<string>();
    for (const f of callers) for (const c of callsOf(rel(f), readFileSync(f, "utf8"))) seen.add(`${c.file} :: ${c.name}`);
    expect([...BACKGROUND_READS].filter((e) => !seen.has(e))).toEqual([]);
  });

  it("the checker itself sees an unwatched call and a watched one (self-test)", () => {
    const bad = `import { saveThing } from "@/app/(app)/x/thing-actions";\nasync function f() { await saveThing(1); }`;
    const good = `import { saveThing } from "@/app/(app)/x/thing-actions";\nasync function f() { await runSave(() => saveThing(1)); }`;
    const nested = `import { saveThing } from "@/app/(app)/x/thing-actions";\nasync function f() { await runSave(async () => { const x = await Promise.all([saveThing(1), other(2)]); return x; }); }`;
    const viaAlias = `import { saveThing as save } from "@/app/(app)/x/thing-actions";\nasync function f() { await save(1); }`;
    const passedAsValue = `import { saveThing } from "@/app/(app)/x/thing-actions";\nconst g = (fn: unknown) => fn;\ng(saveThing);`;
    expect(callsOf("a", bad).map((c) => c.watched)).toEqual([false]);
    expect(callsOf("a", good).map((c) => c.watched)).toEqual([true]);
    expect(callsOf("a", nested).map((c) => c.watched)).toEqual([true]);
    expect(callsOf("a", viaAlias).map((c) => c.watched)).toEqual([false]);
    expect(callsOf("a", passedAsValue)).toEqual([]);
  });

  it("the watcher itself has the long and the short limit, and uploads can switch it off", () => {
    const src = readFileSync(path.join(root, "lib/client/run-save.ts"), "utf8");
    expect(src).toMatch(/SAVE_TIMEOUT_MS\s*=\s*25_000/);
    expect(src).toMatch(/SLOW_SAVE_TIMEOUT_MS\s*=\s*90_000/);
    expect(src).toMatch(/timeoutMs\?: number \| null/);
  });
});
