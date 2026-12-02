import { afterEach, describe, expect, it } from "vitest";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import {
  blank,
  exportedFunctions,
  findAccessProblems,
  findAccountDeletionProblems,
  findServiceRoleImports,
  findSessionSignerImports,
  findUseServerOutsideApp,
  SERVICE_ROLE_ROUTE_FILES,
  hasInlineUseServer,
  isPageFile,
  isRouteFile,
} from "../source-guards";
import { SECRET_GUARDED_ROUTES } from "../route-access";

const ROOT = path.resolve(__dirname, "../../..");
const APP = path.join(ROOT, "app");

describe("the real app folder", () => {
  it("has no private page, route handler or server action without its own session check", () => {
    expect(findAccessProblems(APP)).toEqual([]);
  });

  it("never imports the RLS-bypassing client from a page, layout, route handler or component", () => {
    expect(findServiceRoleImports([APP, path.join(ROOT, "components")], SERVICE_ROLE_ROUTE_FILES).map((f) => path.relative(ROOT, f))).toEqual([]);
  });
});

describe("account deletion stays small and tied to the session", () => {
  it("the real code: one server-key file, one caller, the session's own id, no purge or admin call anywhere else", () => {
    expect(findAccountDeletionProblems(ROOT)).toEqual([]);
  });
});

describe("account deletion guard: planted mistakes are caught", () => {
  const SERVER = `import "server-only";\nexport function accountServerOps(userId: string) { return { purge: async () => {} }; }\n`;
  const ACTION = (call: string, params = "_prev: S, form: FormData") =>
    `"use server";\nimport { accountServerOps } from "@/lib/account/delete-account-server";\nimport { getAuthedUser } from "@/lib/supabase/auth";\n` +
    `export async function deleteMyAccount(${params}) {\n  const user = await getAuthedUser();\n  if (!user) return {};\n  const ops = ${call};\n  await ops.purge();\n  return {};\n}\n`;
  const GOOD = { "lib/account/delete-account-server.ts": SERVER, "app/(app)/settings/account-actions.ts": ACTION("accountServerOps(user.id)") };
  const problems = (files: Record<string, string>) => findAccountDeletionProblems(plant(files));

  it("passes the shape that is meant", () => {
    expect(problems(GOOD)).toEqual([]);
  });

  it("catches an id that does not come from the session", () => {
    expect(problems({ ...GOOD, "app/(app)/settings/account-actions.ts": ACTION('accountServerOps(String(form.get("userId")))') })[0]).toMatch(/must be given exactly user\.id/);
    expect(problems({ ...GOOD, "app/(app)/settings/account-actions.ts": ACTION("accountServerOps(user.id + form.get('x'))") })[0]).toMatch(/must be given exactly user\.id/);
  });

  it("catches an action that takes an id (or anything but the form state and the form)", () => {
    expect(problems({ ...GOOD, "app/(app)/settings/account-actions.ts": ACTION("accountServerOps(user.id)", "userId: string, form: FormData") })[0]).toMatch(/no parameter may carry an id/);
    expect(problems({ ...GOOD, "app/(app)/settings/account-actions.ts": ACTION("accountServerOps(user.id)", "_prev: S, form: FormData, who: string") })[0]).toMatch(/found who/);
  });

  it("catches a second caller of the server-key module, and a second import of it", () => {
    const other = `import { accountServerOps } from "@/lib/account/delete-account-server";\nexport function x(id: string) { return accountServerOps(id); }\n`;
    const p = problems({ ...GOOD, "lib/other/thing.ts": other });
    expect(p.some((m) => /lib\/other\/thing\.ts: only .* may call accountServerOps/.test(m))).toBe(true);
    expect(p.some((m) => /lib\/other\/thing\.ts: only .* may import the account server-key module/.test(m))).toBe(true);
  });

  it("catches purge_user_data or the auth admin interface used anywhere else", () => {
    expect(problems({ ...GOOD, "app/(app)/x/y.ts": `export const f = (c: any) => c.rpc("purge_user_data", { p_user_id: "1" });\n` })[0]).toMatch(/purge_user_data may only be called from/);
    expect(problems({ ...GOOD, "lib/z.ts": `export const g = (c: any) => c.auth.admin.deleteUser("1");\n` })[0]).toMatch(/admin interface may only be used from/);
  });

  it("a mention in a comment or a string is not a call", () => {
    expect(problems({ ...GOOD, "lib/z.ts": `// c.rpc("purge_user_data") and c.auth.admin are only talked about here\nexport const msg = "purge_user_data";\n` })).toEqual([]);
  });

  it("catches a server-key module without server-only, and another file in lib/account using the server key", () => {
    expect(problems({ ...GOOD, "lib/account/delete-account-server.ts": SERVER.replace('import "server-only";\n', "") })[0]).toMatch(/must start with import "server-only"/);
    expect(problems({ ...GOOD, "lib/account/helper.ts": `import { createServiceRoleClient } from "@/lib/supabase/service-role";\nexport const h = createServiceRoleClient;\n` })[0]).toMatch(/only .* in lib\/account\/ may use the server key/);
  });

  it("catches an action that does not take the person from the session, or calls the module twice", () => {
    const noUser = ACTION("accountServerOps(user.id)").replace("const user = await getAuthedUser();", "const user = { id: 'x' };");
    expect(problems({ ...GOOD, "app/(app)/settings/account-actions.ts": noUser }).some((m) => /must come from getAuthedUser/.test(m))).toBe(true);
    const twice = ACTION("accountServerOps(user.id)").replace("await ops.purge();", "await accountServerOps(user.id).purge();");
    expect(problems({ ...GOOD, "app/(app)/settings/account-actions.ts": twice }).some((m) => /exactly once/.test(m))).toBe(true);
  });
});

describe("server actions live only under app/", () => {
  it("components/ and lib/ hold no \"use server\" file or function: those would be endpoints no check reads", () => {
    expect(findUseServerOutsideApp([path.join(ROOT, "components"), path.join(ROOT, "lib")]).map((f) => path.relative(ROOT, f))).toEqual([]);
  });
});

// ---- the guards themselves: plant a mistake in a throwaway copy and see it caught ----------------------------------------------

const made: string[] = [];
afterEach(() => {
  while (made.length) rmSync(made.pop()!, { recursive: true, force: true });
});

/** A throwaway app folder holding the given files (path relative to app/ -> source). */
function plant(files: Record<string, string>): string {
  const dir = mkdtempSync(path.join(tmpdir(), "ulm-guard-"));
  made.push(dir);
  for (const [rel, src] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
    writeFileSync(path.join(dir, rel), src);
  }
  return dir;
}

const APP_LAYOUT = `import { getAuthedUser } from "@/lib/supabase/auth";\nexport default async function L({ children }) { const u = await getAuthedUser(); return children; }\n`;
const problemsOf = (files: Record<string, string>) => findAccessProblems(plant({ "(app)/layout.tsx": APP_LAYOUT, ...files }));

describe("server actions: each function is judged by itself", () => {
  it("catches an unchecked action that sits BEFORE a checked one", () => {
    const p = problemsOf({
      "(app)/books/actions.ts": `"use server";
export async function deleteBook(id: string) { await db.delete(id); }
export async function renameBook(id: string) { await requireUser(); await db.rename(id); }
`,
    });
    expect(p).toHaveLength(1);
    expect(p[0]).toMatch(/books\/actions\.ts: action deleteBook must check the session/);
  });

  it("catches an unchecked action written as `export const x = async ...`, with and without a block body", () => {
    const p = problemsOf({
      "(app)/a/actions.ts": `"use server";
export const wipe = async (id: string) => { await db.wipe(id); };
export const ping = async () => db.ping();
export const ok = async () => { await getAuthedUser(); };
export const okExpr = async () => requireUser();
`,
    });
    expect(p.map((x) => x.replace(/^.*actions\.ts: /, ""))).toEqual([
      "action wipe must check the session itself (or be named in ACTIONS_WITHOUT_SESSION_CHECK)",
      "action ping must check the session itself (or be named in ACTIONS_WITHOUT_SESSION_CHECK)",
    ]);
  });

  it("catches an action with a typed return and destructured parameters", () => {
    const p = problemsOf({
      "(app)/t/actions.ts": `"use server";
export async function save({ a, b }: { a: string; b: number }, formData: FormData): Promise<{ error?: string }> { return {}; }
`,
    });
    expect(p.join("\n")).toMatch(/action save must check/);
  });

  it("does not count a check that is only in a comment or a string", () => {
    const p = problemsOf({
      "(app)/c/actions.ts": `"use server";
// requireUser()
export async function a() { /* getAuthedUser() */ const s = "requireUser()"; await db.x(s); }
`,
    });
    expect(p.join("\n")).toMatch(/action a must check/);
  });

  it("refuses re-exports and inline server actions it cannot read", () => {
    const p = problemsOf({
      "(app)/r/actions.ts": `"use server";\nexport { thing } from "./thing";\n`,
      "(app)/i/page.tsx": `import { requirePageUser } from "@/lib/supabase/auth";
export default async function P() { await requirePageUser(); async function act() { "use server"; await db.x(); } return null; }
`,
    });
    const text = p.join("\n");
    expect(text).toMatch(/r\/actions\.ts: re-exports hide the actions/);
    expect(text).toMatch(/i\/page\.tsx: has an inline use-server function/);
  });

  it("lets a deliberately open action pass only when it is named, not a whole folder", () => {
    const p = problemsOf({
      "(auth)/actions.ts": `"use server";
export async function signIn() {}
export async function signUp() {}
export async function requestPasswordReset() {}
export async function sneaky() {}
`,
    });
    expect(p).toHaveLength(1);
    expect(p[0]).toMatch(/action sneaky/);
  });
});

describe("route handlers: every exported method is judged by itself", () => {
  it("catches an unchecked GET next to a checked POST", () => {
    const p = problemsOf({
      "api/books/route.ts": `export async function GET() { return Response.json(await db.all()); }
export async function POST() { await requireUser(); return Response.json({}); }
`,
    });
    expect(p).toEqual(["api/books/route.ts: GET must call requireUser() or getAuthedUser() itself"]);
  });

  it("catches unchecked handlers written as `export const GET = async ...` and wrapped values", () => {
    const p = problemsOf({
      "api/x/route.ts": `export const GET = async () => Response.json(1);
export const PUT = async () => { await getAuthedUser(); return new Response(); };
export const DELETE = withSomething(async () => new Response());
`,
    });
    expect(p.map((x) => x.replace("api/x/route.ts: ", ""))).toEqual([
      "GET must call requireUser() or getAuthedUser() itself",
      "DELETE must call requireUser() or getAuthedUser() itself",
    ]);
  });

  it("catches every method: PATCH, HEAD, OPTIONS too", () => {
    const p = problemsOf({
      "api/y/route.ts": `export async function PATCH() { return new Response(); }
export async function HEAD() { return new Response(); }
export async function OPTIONS() { return new Response(); }
`,
    });
    expect(p).toHaveLength(3);
  });

  it("sees route.tsx, route.js and route.jsx and page.js / page.jsx, and refuses re-exports", () => {
    expect(["route.ts", "route.tsx", "route.js", "route.jsx"].every((n) => isRouteFile(`app/api/x/${n}`))).toBe(true);
    expect(["page.tsx", "page.ts", "page.js", "page.jsx"].every((n) => isPageFile(`app/x/${n}`))).toBe(true);
    expect(isRouteFile("app/api/x/router.ts")).toBe(false);
    const p = problemsOf({
      "api/a/route.js": `export async function GET() { return new Response(); }\n`,
      "api/b/route.tsx": `export async function POST() { return new Response(); }\n`,
      "api/c/route.jsx": `export { GET } from "./impl";\n`,
      "(app)/d/page.js": `export default function D() { return null; }\n`,
      "(app)/e/page.jsx": `export default function E() { return null; }\n`,
    });
    const text = p.join("\n");
    expect(text).toMatch(/a\/route\.js: GET must call/);
    expect(text).toMatch(/b\/route\.tsx: POST must call/);
    expect(text).toMatch(/c\/route\.jsx: re-exports hide the handlers/);
    expect(text).toMatch(/d\/page\.js: the page itself must call requirePageUser/);
    expect(text).toMatch(/e\/page\.jsx: the page itself must call requirePageUser/);
  });

  it("leaves a public route handler (the emailed-link landing) alone", () => {
    expect(problemsOf({ "auth/confirm/route.ts": `export async function GET() { return new Response(); }\n` })).toEqual([]);
  });
});

describe("pages", () => {
  it("catches a private page outside (app)/ and a page in (app)/ that does not check", () => {
    const p = problemsOf({
      "secret/page.tsx": `export default async function S() { await requirePageUser(); return null; }\n`,
      "(app)/open/page.tsx": `export default function O() { return null; }\n`,
    });
    const text = p.join("\n");
    expect(text).toMatch(/secret\/page\.tsx: \/secret is private, so its page must live under app\/\(app\)\//);
    expect(text).toMatch(/open\/page\.tsx: the page itself must call requirePageUser/);
  });

  it("a check inside a helper function in the same file does not count for the page", () => {
    const p = problemsOf({
      "(app)/h/page.tsx": `async function helper() { await requirePageUser(); }
export default function H() { return null; }
`,
    });
    expect(p.join("\n")).toMatch(/h\/page\.tsx: the page itself must call requirePageUser/);
  });

  it("passes a public page and a correctly guarded one", () => {
    expect(
      problemsOf({
        "page.tsx": `export default function Home() { return null; }\n`,
        "(auth)/login/page.tsx": `export default function Login() { return null; }\n`,
        "(app)/home/page.tsx": `export default async function H() { await requirePageUser(); return null; }\n`,
      }),
    ).toEqual([]);
  });

  it("catches an (app) layout that stopped checking", () => {
    const dir = plant({ "(app)/layout.tsx": `export default function L({ children }) { return children; }\n` });
    expect(findAccessProblems(dir).join("\n")).toMatch(/the \(app\) layout must check the session/);
  });
});

describe("the files allowed to use the RLS-bypassing client are named one by one", () => {
  it("is the route file of each secret-guarded path plus the three connector sign-in routes, and nothing else", () => {
    expect(SERVICE_ROLE_ROUTE_FILES).toEqual([
      "app/api/self-mastery/ingestion/step/route.ts",
      "app/api/notifications/due/route.ts",
      "app/api/mcp/oauth/register/route.ts",
      "app/api/mcp/oauth/token/route.ts",
      "app/api/mcp/oauth/authorize/route.ts",
      "app/api/mcp/route.ts",
    ]);
    expect(SERVICE_ROLE_ROUTE_FILES.slice(0, 2)).toEqual(Object.keys(SECRET_GUARDED_ROUTES).map((url) => `app${url}/route.ts`));
  });
});

describe("the scanner", () => {
  it("blanks comments and strings but keeps code and line breaks", () => {
    const out = blank(`const a = "x // y"; // tail\n/* c\nd */ run();`);
    expect(out).not.toMatch(/tail|x \/\/ y|c\s*d/);
    expect(out).toContain("run()");
    expect(out.split("\n")).toHaveLength(3);
  });

  it("cuts each exported function by itself, including generics, return types with braces and arrow forms", () => {
    const fns = exportedFunctions(`
export async function a<T>(x: T): Promise<{ ok: boolean }> { return { ok: true }; }
export const b = async ({ q }: { q: string }): Promise<void> => { await go(q); };
export const c = async () => other();
export default async function () { await requireUser(); }
`);
    const byName = Object.fromEntries(fns.map((f) => [f.name, f.body]));
    expect(Object.keys(byName).sort()).toEqual(["a", "b", "c", "default"]);
    expect(byName.a).toContain("ok: true");
    expect(byName.a).not.toContain("go(");
    expect(byName.b).toContain("go(q)");
    expect(byName.c).toContain("other()");
    expect(byName.c).not.toContain("requireUser");
    expect(byName.default).toContain("requireUser");
  });

  it("only flags an inline \"use server\" in a file that is not an actions file", () => {
    expect(hasInlineUseServer(`"use server";\nexport async function a() {}`)).toBe(false);
    expect(hasInlineUseServer(`export default function P() { async function f() { "use server"; } }`)).toBe(true);
    expect(hasInlineUseServer(`// "use server" is documented here\nexport const x = 1;`)).toBe(false);
  });
});

describe("the \"use server\" scan outside app/", () => {
  it("catches a whole actions file and an inline server function planted in components/ or lib/", () => {
    const dir = plant({
      "components/evil-actions.ts": `"use server";\nexport async function wipe() { await db.wipe(); }\n`,
      "components/panel.tsx": `export function Panel() { async function go() { "use server"; await db.x(); } return null; }\n`,
      "lib/helpers.ts": `// "use server" mentioned only in a comment\nexport const a = 1;\n`,
      "lib/clean.ts": `export const b = 2;\n`,
    });
    const found = findUseServerOutsideApp([path.join(dir, "components"), path.join(dir, "lib")]).map((f) => path.relative(dir, f)).sort();
    expect(found).toEqual(["components/evil-actions.ts", "components/panel.tsx"]);
  });

  it("does not read test folders", () => {
    const dir = plant({ "components/__tests__/x.test.ts": `"use server";\n` });
    expect(findUseServerOutsideApp([path.join(dir, "components")])).toEqual([]);
  });
});

describe("startsWithUseServer", () => {
  it("reads the directive after leading comments, but not a comment that only mentions it", async () => {
    const { startsWithUseServer } = await import("../source-guards");
    expect(startsWithUseServer(`"use server";\nexport async function a() {}`)).toBe(true);
    expect(startsWithUseServer(`// header\n/* more */\n'use server'\nexport async function a() {}`)).toBe(true);
    expect(startsWithUseServer(`// "use server" is mentioned here only\nexport const a = 1;`)).toBe(false);
    expect(startsWithUseServer(`/* "use server" */ export const a = 1;`)).toBe(false);
  });
});

describe("public machine routes (the processing route): its own secret check, first, every method", () => {
  const STEP = "api/self-mastery/ingestion/step/route.ts";
  const GOOD = `import { NextResponse } from "next/server";
import { requireIngestionSecret } from "@/lib/self-mastery/ingestion/route-secret";
export async function POST(request: Request) {
  const denied = requireIngestionSecret(request);
  if (denied) return denied;
  return NextResponse.json({ ok: true });
}
`;

  it("passes the handler that checks the secret first and returns the refusal", () => {
    expect(problemsOf({ [STEP]: GOOD })).toEqual([]);
  });

  it("catches a handler with no secret check at all", () => {
    const p = problemsOf({ [STEP]: `export async function POST(request: Request) { return Response.json({ ok: true }); }\n` });
    expect(p).toHaveLength(1);
    expect(p[0]).toMatch(/POST on \/api\/self-mastery\/ingestion\/step must call its secret check itself/);
  });

  it("catches a check that is only in a comment or a string", () => {
    const p = problemsOf({ [STEP]: `export async function POST(request: Request) {\n  // requireIngestionSecret(request)\n  const note = "requireIngestionSecret(request)";\n  return Response.json({ ok: note });\n}\n` });
    expect(p[0]).toMatch(/must call its secret check itself/);
  });

  it("catches a handler that opens a database client or awaits BEFORE the check", () => {
    const early = problemsOf({
      [STEP]: `import { requireIngestionSecret } from "x";\nexport async function POST(request: Request) {\n  const supabase = createServiceRoleClient();\n  const denied = requireIngestionSecret(request);\n  if (denied) return denied;\n  return Response.json({});\n}\n`,
    });
    expect(early[0]).toMatch(/must run its secret check FIRST/);
    const awaited = problemsOf({
      [STEP]: `export async function POST(request: Request) {\n  await somethingSlow();\n  const denied = requireIngestionSecret(request);\n  if (denied) return denied;\n  return Response.json({});\n}\n`,
    });
    expect(awaited[0]).toMatch(/must run its secret check FIRST/);
  });

  it("catches a handler that calls the check but drops its answer", () => {
    const p = problemsOf({ [STEP]: `export async function POST(request: Request) {\n  requireIngestionSecret(request);\n  return Response.json({});\n}\n` });
    expect(p[0]).toMatch(/must return the refusal/);
  });

  it("judges EVERY method on its own: an unchecked GET next to a checked POST is caught", () => {
    const p = problemsOf({ [STEP]: GOOD + `export async function GET() { return Response.json({ leak: 1 }); }\n` });
    expect(p).toHaveLength(1);
    expect(p[0]).toMatch(/GET on \/api\/self-mastery\/ingestion\/step must call its secret check itself/);
  });

  it("catches a re-export that hides the handlers", () => {
    const p = problemsOf({ [STEP]: `export { POST } from "./elsewhere";\n` });
    expect(p.join("\n")).toMatch(/re-exports hide the handlers/);
  });

  it("does not exempt a lookalike path: a route under the step path needs a session like any private route", () => {
    const p = problemsOf({ "api/self-mastery/ingestion/step/extra/route.ts": GOOD });
    expect(p[0]).toMatch(/must call requireUser\(\) or getAuthedUser\(\) itself/);
  });

  it("allows the service-role client only in the named secret-guarded route file, and still catches it anywhere else", () => {
    const dir = plant({
      [STEP]: `import { createServiceRoleClient } from "@/lib/supabase/service-role";\n`,
      "(app)/home/page.tsx": `import { createServiceRoleClient } from "@/lib/supabase/service-role";\n`,
    });
    const found = findServiceRoleImports([dir], ["api/self-mastery/ingestion/step/route.ts"]).map((f) => path.relative(dir, f));
    expect(found).toEqual(["(app)/home/page.tsx"]);
  });
});

describe("the health address: open on purpose, and it may say nothing but that the app is up", () => {
  const HEALTH = "api/health/route.ts";
  const GOOD = `import { NextResponse } from "next/server";\nexport function GET() {\n  return NextResponse.json({ status: "ok" });\n}\n`;

  it("passes the small handler that answers a fixed body", () => {
    expect(problemsOf({ [HEALTH]: GOOD })).toEqual([]);
  });

  it.each([
    ["reads a setting", `export function GET() { return Response.json({ status: "ok", url: process.env.NEXT_PUBLIC_SUPABASE_URL }); }\n`],
    ["reads the request", `export function GET(request: Request) { return Response.json({ status: "ok", from: request.url }); }\n`],
    ["reads the headers", `export function GET() { return Response.json({ h: headers() }); }\n`],
    ["awaits something", `export async function GET() { await somethingSlow(); return Response.json({ status: "ok" }); }\n`],
    ["opens a database client", `export function GET() { const supabase = createClient(); return Response.json({ status: "ok" }); }\n`],
  ])("catches a handler that %s", (_name, src) => {
    expect(problemsOf({ [HEALTH]: src }).join("\n")).toMatch(/must not read settings, the request or a database/);
  });

  it("catches an import of anything but next/server", () => {
    const p = problemsOf({ [HEALTH]: `import { version } from "@/lib/version";\n` + GOOD });
    expect(p.join("\n")).toMatch(/may import nothing but next\/server/);
  });

  it("catches a dynamic import or require", () => {
    expect(problemsOf({ [HEALTH]: `export async function GET() { return Response.json((await import("x")).y); }\n` }).join("\n")).toMatch(/may import nothing/);
  });

  it("answers GET only: a POST on the health address is caught", () => {
    const p = problemsOf({ [HEALTH]: GOOD + `export function POST() { return Response.json({ status: "ok" }); }\n` });
    expect(p.join("\n")).toMatch(/may only answer GET/);
  });

  it("does not exempt a lookalike path: a route under the health path needs a session like any private route", () => {
    const p = problemsOf({ "api/health/details/route.ts": GOOD });
    expect(p[0]).toMatch(/must call requireUser\(\) or getAuthedUser\(\) itself/);
  });
});

describe("the connector's open sign-in routes: each one is its own wall", () => {
  const GATE = `  if (!connectorEnabled()) return connectorOffResponse();\n`;
  const DOC = `import { NextResponse } from "next/server";\nexport async function GET(request: Request) {\n${GATE}  return NextResponse.json({ ok: true });\n}\nexport async function OPTIONS() { return new Response(null, { status: 204 }); }\n`;
  const REGISTER = `import { hashRegistrationIp } from "@/lib/mcp/oauth";\nexport async function POST(request: Request) {\n${GATE}  const h = hashRegistrationIp("x");\n  return Response.json({});\n}\n`;
  const TOKEN = `import { noteAuthFailure } from "@/lib/mcp/auth-failure-limit";\nexport async function POST(request: Request) {\n${GATE}  await noteAuthFailure(null, request);\n  return Response.json({});\n}\n`;
  const AUTHORIZE = `import { getAuthedUser } from "@/lib/supabase/auth";\nimport { isSameOriginRequest } from "@/lib/mcp/authorize-guards";\nexport async function GET(request: Request) {\n${GATE}  const u = await getAuthedUser();\n  return Response.json({});\n}\nexport async function POST(request: Request) {\n${GATE}  if (!isSameOriginRequest(request.headers, [])) return Response.json({}, { status: 403 });\n  const form = await request.formData();\n  const u = await getAuthedUser();\n  return Response.json({});\n}\n`;
  const BEARER = `import { actAsTokenOwner } from "@/lib/mcp/act-as";\nimport { noteAuthFailure } from "@/lib/mcp/auth-failure-limit";\nexport async function GET(request: Request) {\n${GATE}  await actAsTokenOwner(null, "t");\n  await noteAuthFailure(null, request);\n  return Response.json({});\n}\nexport async function POST(request: Request) {\n${GATE}  await actAsTokenOwner(null, "t");\n  await noteAuthFailure(null, request);\n  return Response.json({});\n}\nexport async function DELETE(request: Request) {\n${GATE}  await actAsTokenOwner(null, "t");\n  await noteAuthFailure(null, request);\n  return Response.json({});\n}\n`;
  const BEARER_FILE = "api/mcp/route.ts";
  const DISCOVERY = ".well-known/oauth-authorization-server/route.ts";
  const REGISTER_FILE = "api/mcp/oauth/register/route.ts";
  const TOKEN_FILE = "api/mcp/oauth/token/route.ts";
  const AUTHORIZE_FILE = "api/mcp/oauth/authorize/route.ts";
  const ALL: Record<string, string> = { [BEARER_FILE]: BEARER, [DISCOVERY]: DOC, [REGISTER_FILE]: REGISTER, [TOKEN_FILE]: TOKEN, [AUTHORIZE_FILE]: AUTHORIZE };

  it("passes the shapes that are meant", () => {
    expect(problemsOf(ALL)).toEqual([]);
  });

  it.each([BEARER_FILE, DISCOVERY, REGISTER_FILE, TOKEN_FILE, AUTHORIZE_FILE])("catches %s without the first-statement gate", (file) => {
    const src = ALL[file].replace(GATE, "");
    expect(problemsOf({ ...ALL, [file]: src }).join("\n")).toMatch(/must start with `if \(!connectorEnabled\(\)\) return connectorOffResponse\(\);`/);
  });

  it("catches a gate that is not first (work done before it)", () => {
    const src = REGISTER.replace(GATE, `  const early = hashRegistrationIp("x");\n${GATE}`);
    expect(problemsOf({ ...ALL, [REGISTER_FILE]: src }).join("\n")).toMatch(/must start with/);
  });

  it("catches a gate that does not return", () => {
    const src = TOKEN.replace(GATE, `  if (!connectorEnabled()) connectorOffResponse();\n`);
    expect(problemsOf({ ...ALL, [TOKEN_FILE]: src }).join("\n")).toMatch(/must start with/);
  });

  it.each([
    ["a database client", `import { createServiceRoleClient } from "@/lib/supabase/service-role";\n` + DOC.replace("return NextResponse", "const db = createServiceRoleClient(); return NextResponse")],
    ["a cookie", DOC.replace("return NextResponse", "cookies(); return NextResponse")],
    ["a person's session", `import { getAuthedUser } from "@/lib/supabase/auth";\n` + DOC.replace("return NextResponse", "await getAuthedUser(); return NextResponse")],
  ])("catches a discovery document that touches %s", (_n, src) => {
    expect(problemsOf({ ...ALL, [DISCOVERY]: src }).join("\n")).toMatch(/is a static document/);
  });

  it("catches a discovery document that answers POST", () => {
    expect(problemsOf({ ...ALL, [DISCOVERY]: DOC + `export async function POST() {\n${GATE}  return Response.json({});\n}\n` }).join("\n")).toMatch(/may only answer GET\/OPTIONS/);
  });

  it("catches register or token that read a cookie or a person's session", () => {
    expect(problemsOf({ ...ALL, [REGISTER_FILE]: REGISTER.replace("const h", "cookies(); const h") }).join("\n")).toMatch(/must not read a cookie or a person's session/);
    expect(problemsOf({ ...ALL, [TOKEN_FILE]: `import { getAuthedUser } from "@/lib/supabase/auth";\n` + TOKEN.replace("await noteAuthFailure", "await getAuthedUser(); await noteAuthFailure") }).join("\n")).toMatch(/must not read a cookie or a person's session/);
    expect(problemsOf({ ...ALL, [TOKEN_FILE]: `import { createClient } from "@/lib/supabase/server";\n` + TOKEN }).join("\n")).toMatch(/must not read a cookie or a person's session/);
  });

  it("catches register without its address hash and token without its failure counter", () => {
    expect(problemsOf({ ...ALL, [REGISTER_FILE]: REGISTER.replace("hashRegistrationIp(\"x\")", "\"x\"") }).join("\n")).toMatch(/must keep its limit/);
    expect(problemsOf({ ...ALL, [TOKEN_FILE]: TOKEN.replace("await noteAuthFailure(null, request);", "") }).join("\n")).toMatch(/must keep its limit/);
  });

  it("catches register or token that answer GET", () => {
    expect(problemsOf({ ...ALL, [TOKEN_FILE]: TOKEN + `export async function GET() {\n${GATE}  return Response.json({});\n}\n` }).join("\n")).toMatch(/may only answer POST/);
  });

  it("catches the entry address that reads a cookie or a person's session, signs itself, or skips the verified path or its limit", () => {
    expect(problemsOf({ ...ALL, [BEARER_FILE]: BEARER.replace("await actAsTokenOwner(null, \"t\");", "cookies();") }).join("\n")).toMatch(/must not read a cookie|must authenticate through actAsTokenOwner/);
    expect(problemsOf({ ...ALL, [BEARER_FILE]: BEARER.replace(/await actAsTokenOwner\(null, "t"\);/g, "") }).join("\n")).toMatch(/must authenticate through actAsTokenOwner/);
    expect(problemsOf({ ...ALL, [BEARER_FILE]: BEARER.replace(/await noteAuthFailure\(null, request\);/g, "") }).join("\n")).toMatch(/must keep its failed-try limit/);
    expect(problemsOf({ ...ALL, [BEARER_FILE]: BEARER + "const j = mintSessionJwt;\n" }).join("\n")).toMatch(/must not sign a session itself/);
    expect(problemsOf({ ...ALL, [BEARER_FILE]: BEARER + `export async function PUT() {\n${GATE}  return Response.json({});\n}\n` }).join("\n")).toMatch(/may only answer GET\/POST\/DELETE/);
  });

  it("catches authorize that does not read the cookie session itself", () => {
    expect(problemsOf({ ...ALL, [AUTHORIZE_FILE]: AUTHORIZE.replace(/getAuthedUser\(\)/g, "null") }).join("\n")).toMatch(/must read the person's cookie session itself/);
  });

  it("catches authorize POST without the same-origin check, or with it after the form is read", () => {
    expect(problemsOf({ ...ALL, [AUTHORIZE_FILE]: AUTHORIZE.replace(/  if \(!isSameOriginRequest[^\n]*\n/, "") }).join("\n")).toMatch(/POST on .* must check isSameOriginRequest/);
    const late = AUTHORIZE.replace(/(  if \(!isSameOriginRequest[^\n]*\n)(  const form = [^\n]*\n)/, "$2$1");
    expect(problemsOf({ ...ALL, [AUTHORIZE_FILE]: late }).join("\n")).toMatch(/BEFORE it reads the form/);
  });

  it("does not exempt a lookalike path: a longer path under a connector path needs a session like any private route", () => {
    for (const where of ["api/mcp/oauth/token/extra/route.ts", "api/mcp/oauth/authorize/x/route.ts", ".well-known/oauth-authorization-server/x/route.ts", "api/mcp/oauth/route.ts", "api/mcp/x/route.ts", "api/mcpx/route.ts"]) {
      expect(problemsOf({ [where]: DOC })[0]).toMatch(/must call requireUser\(\) or getAuthedUser\(\) itself/);
    }
  });
});

describe("the auth service's admin interface: the connector's active-user check may read one person, nothing more", () => {
  const SERVER = `import "server-only";\nexport function accountServerOps(userId: string) { return { purge: async () => {} }; }\n`;
  const ACTION = `"use server";\nimport { accountServerOps } from "@/lib/account/delete-account-server";\nimport { getAuthedUser } from "@/lib/supabase/auth";\nexport async function deleteMyAccount(_prev: S, form: FormData) {\n  const user = await getAuthedUser();\n  if (!user) return {};\n  const ops = accountServerOps(user.id);\n  await ops.purge();\n  return {};\n}\n`;
  const BASE = { "lib/account/delete-account-server.ts": SERVER, "app/(app)/settings/account-actions.ts": ACTION };
  const ACTIVE = (call: string) => `import "server-only";\nexport async function isUserActive(supabase: any, id: string) { const r = await supabase.auth.admin.${call}; return !!r; }\n`;
  const problems = (files: Record<string, string>) => findAccountDeletionProblems(plant({ ...BASE, ...files }));

  it("passes the one read in lib/mcp/active-user.ts", () => {
    expect(problems({ "lib/mcp/active-user.ts": ACTIVE("getUserById(id)") })).toEqual([]);
  });

  it.each(["deleteUser(id)", "signOut(id)", "listUsers()", "updateUserById(id, {})", "createUser({})"])("catches any other admin call in that file: %s", (call) => {
    expect(problems({ "lib/mcp/active-user.ts": ACTIVE(call) }).join("\n")).toMatch(/lib\/mcp\/active-user\.ts: may use only auth\.admin\.getUserById/);
  });

  it("catches the same read in any other file", () => {
    expect(problems({ "lib/mcp/other.ts": ACTIVE("getUserById(id)") }).join("\n")).toMatch(/lib\/mcp\/other\.ts: the auth service's admin interface may only be used from/);
    expect(problems({ "app/api/x/route.ts": ACTIVE("getUserById(id)") }).join("\n")).toMatch(/app\/api\/x\/route\.ts: the auth service's admin interface may only be used from/);
  });
});

describe("the connector's session signer: only the one verified path may import it", () => {
  it("the real code: nothing but lib/mcp/act-as.ts imports lib/mcp/session.ts", () => {
    expect(findSessionSignerImports(ROOT)).toEqual([]);
  });

  const GOOD = { "lib/mcp/act-as.ts": `import { mintSessionJwt } from "./session";\nexport const x = mintSessionJwt;\n`, "lib/mcp/session.ts": `export async function mintSessionJwt() {}\n` };
  const problemsFor = (files: Record<string, string>) => findSessionSignerImports(plant({ ...GOOD, ...files }));

  it("passes the shape that is meant", () => {
    expect(problemsFor({})).toEqual([]);
  });

  it.each([
    ["a route handler, by the alias", "app/api/mcp/route.ts", `import { mintSessionJwt } from "@/lib/mcp/session";\n`],
    ["a tool file next to it, relative", "lib/mcp/tools/read.ts", `import { mintSessionJwt } from "../session";\n`],
    ["a sibling file, relative", "lib/mcp/other.ts", `import { mintSessionJwt } from "./session";\n`],
    ["a dynamic import", "lib/mcp/dyn.ts", `export const f = () => import("@/lib/mcp/session");\n`],
    ["a require", "lib/mcp/req.ts", `const s = require("./session");\n`],
    ["a component", "components/x.tsx", `import { mintSessionJwt } from "@/lib/mcp/session";\n`],
    ["an actions file", "app/(app)/settings/a-actions.ts", `"use server";\nimport { buildUserScopedClient } from "@/lib/mcp/session.ts";\n`],
  ])("catches %s", (_n, file, src) => {
    expect(problemsFor({ [file]: src }).join("\n")).toMatch(new RegExp(`${file.replace(/[()/.]/g, "\\$&")}: only lib/mcp/act-as.ts may import the session signer`));
  });

  it("does not count a mention in a comment", () => {
    expect(problemsFor({ "lib/mcp/note.ts": `// import { mintSessionJwt } from "./session";\nexport const a = 1;\n` })).toEqual([]);
  });
});
