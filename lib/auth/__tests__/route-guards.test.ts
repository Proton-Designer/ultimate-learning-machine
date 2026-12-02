import { describe, expect, it } from "vitest";
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { classifyPath } from "../route-access";

/**
 * Guard rails for every card that adds a page or an API route. They read the source tree, so a new private page or
 * route that forgets its session check fails here instead of shipping.
 */
const ROOT = path.resolve(__dirname, "../../..");
const APP = path.join(ROOT, "app");

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    if (name === "__tests__") return [];
    const full = path.join(dir, name);
    return statSync(full).isDirectory() ? walk(full) : [full];
  });
}

/** app/(app)/home/page.tsx -> /home ; route groups "(x)" are not part of the URL. */
function urlOf(file: string): string {
  const rel = path.relative(APP, path.dirname(file)).split(path.sep).filter((s) => s && !/^\(.*\)$/.test(s));
  return "/" + rel.join("/");
}
const inAppGroup = (file: string) => path.relative(APP, file).split(path.sep)[0] === "(app)";

const files = walk(APP);
const pages = files.filter((f) => /\/page\.tsx$/.test(f));
const routes = files.filter((f) => /\/route\.ts$/.test(f));
const read = (f: string) => readFileSync(f, "utf8");

describe("every page", () => {
  it.each(pages.map((p) => [path.relative(ROOT, p), p]))("%s is public by name or sits under the guarded (app) layout", (_n, file) => {
    const url = urlOf(file);
    if (classifyPath(url) === "public") return;
    expect(inAppGroup(file), `${url} is private, so its page must live under app/(app)/`).toBe(true);
    // layouts are not re-rendered on every client-side navigation, so the page checks for itself too
    expect(/requirePageUser\(\)|getAuthedUser\(\)/.test(read(file)), `${url}: call requirePageUser() in the page`).toBe(true);
  });

  it("the (app) layout checks the session itself and sends signed-out people to /login", () => {
    const layout = read(path.join(APP, "(app)", "layout.tsx"));
    expect(layout).toMatch(/getAuthedUser\(\)/);
    expect(layout).toMatch(/redirect\(LOGIN_PATH\)/);
  });
});

describe("every route handler", () => {
  it.each(routes.map((r) => [path.relative(ROOT, r), r]))("%s is on the public list or checks the session", (_n, file) => {
    const url = urlOf(file);
    if (classifyPath(url) === "public") return;
    const src = read(file);
    expect(/requireUser\(|getAuthedUser\(/.test(src), `${url} is private: call requireUser() or getAuthedUser()`).toBe(true);
  });
});

describe("every server action file", () => {
  const actionFiles = files.filter((f) => /\.tsx?$/.test(f) && /^\s*["']use server["']/.test(read(f)));
  it("exists", () => expect(actionFiles.length).toBeGreaterThan(0));
  it.each(actionFiles.map((f) => [path.relative(ROOT, f), f]))("%s: actions outside the sign-in screens check the session", (_n, file) => {
    const rel = path.relative(APP, file);
    if (rel.startsWith("(auth)")) return; // sign-in, sign-up and reset request are for signed-out people
    const src = read(file);
    // sign-out only needs the caller's own session cookies; any other action must check who is calling
    const exported = [...src.matchAll(/export async function (\w+)/g)].map((m) => m[1]);
    for (const name of exported) {
      if (name === "signOut") continue;
      const body = src.slice(src.indexOf(`export async function ${name}`));
      expect(/getAuthedUser\(\)|requireUser\(\)/.test(body), `${name} must check the session`).toBe(true);
    }
  });
});

describe("the RLS-bypassing client", () => {
  it("is never imported by a page, layout, route handler or component (user-facing code uses the caller's own client)", () => {
    const offenders = [...walk(APP), ...walk(path.join(ROOT, "components"))]
      .filter((f) => /\.tsx?$/.test(f))
      .filter((f) => /supabase\/service-role/.test(read(f)))
      .map((f) => path.relative(ROOT, f));
    // route handlers acting for the server itself (timers, workers) may be allowed here later, by name, with a reason
    expect(offenders).toEqual([]);
  });

  it("is never imported from client code", () => {
    const clientFiles = [...walk(APP), ...walk(path.join(ROOT, "components"))]
      .filter((f) => /\.tsx?$/.test(f))
      .filter((f) => /^\s*["']use client["']/.test(read(f)));
    for (const f of clientFiles) expect(read(f)).not.toMatch(/service-role/);
  });
});
