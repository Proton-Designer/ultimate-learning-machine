// A quick smoke test of the running local stack (scripts/local-stack/start.sh): do the pages answer, does the sign-in wall hold, can the two
// made-up people sign in, and do they see only their own rows. Plain Node (no packages). It only talks to this machine.
//   node scripts/local-stack/smoke.mjs            (ULM_LS_SUFFIX=-b for a second stack)
import { readFileSync, existsSync } from "node:fs";

const SUF = process.env.ULM_LS_SUFFIX ?? "";
const STATE = process.env.ULM_LS_STATE_DIR ?? `.local-stack${SUF}`;
if (!existsSync(`${STATE}/ports.env`)) {
  console.error(`no ${STATE}/ports.env: start the stack first (scripts/local-stack/start.sh)`);
  process.exit(2);
}
const cfg = Object.fromEntries(readFileSync(`${STATE}/ports.env`, "utf8").split("\n").filter(Boolean).map((l) => l.split(/=(.*)/s).slice(0, 2)));
const people = JSON.parse(readFileSync(`${STATE}/people.json`, "utf8"));
const envFile = Object.fromEntries(readFileSync(`${STATE}/env`, "utf8").split("\n").filter(Boolean).map((l) => l.split(/=(.*)/s).slice(0, 2)));
const ANON = envFile.NEXT_PUBLIC_SUPABASE_ANON_KEY;

let failures = 0;
const check = (name, ok, detail = "") => {
  if (!ok) failures++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok ? "" : detail ? `  -> ${detail}` : ""}`);
};
const get = (path, init = {}) => fetch(`${cfg.APP_URL}${path}`, { redirect: "manual", ...init });
const UUID = "00000000-0000-4000-8000-000000000001";

// ---- the app answers
{
  const r = await get("/api/health");
  check("GET /api/health answers ok", r.status === 200 && (await r.json()).status === "ok", String(r.status));
}
for (const path of ["/", "/login", "/signup", "/forgot-password"]) {
  const r = await get(path);
  check(`public page ${path} answers 200`, r.status === 200, String(r.status));
}

// ---- the sign-in wall (signed out)
const PRIVATE_PAGES = ["/home", "/library", "/review", "/settings", "/read/speed-test", "/reset-password", `/library/${UUID}`, `/read/${UUID}`];
for (const path of PRIVATE_PAGES) {
  const r = await get(path);
  const to = r.headers.get("location") ?? "";
  check(`private page ${path} signed out -> sign-in page`, [302, 303, 307, 308].includes(r.status) && new URL(to, cfg.APP_URL).pathname === "/login", `${r.status} ${to}`);
}
for (const path of ["/api/reader/position", "/api/reader/session", "/api/reader/settings", "/api/anything-else"]) {
  const r = await get(path);
  check(`private API ${path} signed out -> 401 (never a redirect)`, r.status === 401, String(r.status));
}
{
  const r = await get("/api/self-mastery/ingestion/step", { method: "POST" });
  check("processing route without its secret is refused", [401, 403, 503].includes(r.status), String(r.status));
}
{
  const r = await get("/login/extra");
  check("a path next to a public page is not public (/login/extra)", r.status !== 200, String(r.status));
}

// ---- the other services of the stack
{
  const r = await fetch(`${cfg.GATEWAY_URL}/mail`);
  check("mail page answers", r.status === 200, String(r.status));
  const ai = await fetch(`${cfg.GATEWAY_URL}/ai/api.deepseek.com/chat/completions`, { method: "POST", body: JSON.stringify({ model: "x", messages: [{ role: "user", content: "hi" }] }) });
  check("fake AI answers (and says it is fake)", ai.status === 200 && JSON.stringify(await ai.json()).includes("fake"), String(ai.status));
}

// ---- the two people sign in, and see only their own rows
async function signIn(person) {
  const r = await fetch(`${cfg.GATEWAY_URL}/auth/v1/token?grant_type=password`, { method: "POST", headers: { apikey: ANON, "content-type": "application/json" }, body: JSON.stringify(person) });
  return r.ok ? await r.json() : null;
}
/** The cookie(s) the app's own sign-in would set (@supabase/ssr: base64url JSON, in chunks of 3180 characters). */
function sessionCookies(session) {
  const key = `sb-${new URL(cfg.GATEWAY_URL).hostname.split(".")[0]}-auth-token`;
  const value = `base64-${Buffer.from(JSON.stringify(session)).toString("base64url")}`;
  if (value.length <= 3180) return `${key}=${value}`;
  const chunks = value.match(/.{1,3180}/g);
  return chunks.map((c, i) => `${key}.${i}=${c}`).join("; ");
}
const A = await signIn(people.a);
const B = await signIn(people.b);
check("person A can sign in", !!A?.access_token);
check("person B can sign in", !!B?.access_token);
if (A?.access_token && B?.access_token) {
  const cookieA = sessionCookies(A);
  for (const path of ["/library", "/review", "/settings", "/read/speed-test"]) {
    const r = await get(path, { headers: { cookie: cookieA } });
    check(`signed in as A: ${path} answers 200`, r.status === 200, `${r.status} ${r.headers.get("location") ?? ""}`);
  }
  {
    const r = await get("/home", { headers: { cookie: cookieA } });
    // the page redirects from inside the page: the dev server may answer 200 with the redirect in the page instead of a 307
    const body = r.status === 200 ? await r.text() : "";
    check("signed in as A: /home sends on to the library", ([302, 307, 308].includes(r.status) && new URL(r.headers.get("location") ?? "", cfg.APP_URL).pathname === "/library") || (r.status === 200 && body.includes("/library")), `${r.status} ${r.headers.get("location") ?? ""}`);
  }
  {
    const r = await get("/login", { headers: { cookie: cookieA } });
    check("signed in: /login sends the person home", [302, 307, 308].includes(r.status) && new URL(r.headers.get("location") ?? "", cfg.APP_URL).pathname === "/home", String(r.status));
  }
  {
    const r = await get("/api/reader/settings", { headers: { cookie: cookieA } });
    check("signed in as A: the reader settings API answers (not 401)", r.status !== 401, String(r.status));
  }
  // row security through the real API: A makes a book, B does not see it
  const rest = (token) => ({ apikey: ANON, authorization: `Bearer ${token}`, "content-type": "application/json", prefer: "return=representation" });
  const made = await fetch(`${cfg.GATEWAY_URL}/rest/v1/books`, { method: "POST", headers: rest(A.access_token), body: JSON.stringify({ title: "Smoke book of A" }) });
  const madeRows = made.ok ? await made.json() : [];
  check("A can create a book", made.status === 201 && madeRows.length === 1, String(made.status));
  const seenByB = await (await fetch(`${cfg.GATEWAY_URL}/rest/v1/books?select=id,title`, { headers: rest(B.access_token) })).json();
  const seenByA = await (await fetch(`${cfg.GATEWAY_URL}/rest/v1/books?select=id,title`, { headers: rest(A.access_token) })).json();
  check("B does not see A's book", Array.isArray(seenByB) && !seenByB.some((b) => b.title === "Smoke book of A"));
  check("A sees their own book", Array.isArray(seenByA) && seenByA.some((b) => b.title === "Smoke book of A"));
  if (madeRows[0]) await fetch(`${cfg.GATEWAY_URL}/rest/v1/books?id=eq.${madeRows[0].id}`, { method: "DELETE", headers: rest(A.access_token) });
}

// ---- nothing left the machine
{
  const lines = (existsSync(`${STATE}/outgoing.log`) ? readFileSync(`${STATE}/outgoing.log`, "utf8").trim() : "").split("\n").filter(Boolean);
  // Next.js's own start-up check for security advisories (next/dist/lib/upgrade) is refused by the stack: expected, harmless, not the app's code
  const own = lines.filter((l) => l.includes("next/dist/lib/upgrade/"));
  const app = lines.filter((l) => !l.includes("next/dist/lib/upgrade/"));
  if (own.length > 0) console.log(`INFO  Next.js's own dev-start advisory check was refused ${own.length} time(s) (expected)`);
  check("the app attempted no call to the internet (outgoing.log has nothing but Next's own check)", app.length === 0, app[0]);
}
console.log(failures === 0 ? "\nSMOKE OK" : `\nSMOKE FAILED: ${failures} check(s)`);
process.exit(failures === 0 ? 0 : 1);
