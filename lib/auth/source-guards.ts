/**
 * Source-reading guards behind lib/auth/__tests__/route-guards.test.ts. They read the code of the app folder and name every
 * private page, route handler and server action that does not check the session ON ITS OWN. They are plain functions over a
 * folder so the tests can also run them on a throwaway folder with planted mistakes and see them caught.
 *
 * Not a parser: comments and string contents are blanked first (a check inside a comment or a string does not count), then each
 * exported function is cut out by matching braces and looked at by itself. What it cannot analyse it REFUSES (re-exports,
 * inline "use server" functions, unreadable shapes) instead of letting it pass.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { classifyPath, OAUTH_ROUTES, OPEN_STATUS_ROUTES, PHONE_ROUTES, SECRET_GUARDED_ROUTES, SESSION_CREATING_ROUTES } from "./route-access";

export const SESSION_CHECK = /\b(?:requireUser|getAuthedUser|requirePageUser)\s*\(/;
export const HANDLER_METHODS = ["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"] as const;

/** Server actions that are deliberately open (the sign-in screens, and sign-out). Named one by one, never a whole folder. */
export const ACTIONS_WITHOUT_SESSION_CHECK: Record<string, readonly string[]> = {
  "(auth)/actions.ts": ["signIn", "signUp", "requestPasswordReset"],
  "(app)/actions.ts": ["signOut"],
};

/** Replace comments and the inside of string/template literals with spaces (newlines kept), so searches only see code. */
export function blank(src: string): string {
  let out = "";
  let i = 0;
  while (i < src.length) {
    const c = src[i];
    const n = src[i + 1];
    if (c === "/" && n === "/") {
      while (i < src.length && src[i] !== "\n") (out += " "), i++;
      continue;
    }
    if (c === "/" && n === "*") {
      const end = src.indexOf("*/", i + 2);
      const stop = end === -1 ? src.length : end + 2;
      out += src.slice(i, stop).replace(/[^\n]/g, " ");
      i = stop;
      continue;
    }
    if (c === '"' || c === "'" || c === "`") {
      const start = i;
      i++;
      while (i < src.length && src[i] !== c) {
        if (src[i] === "\\") i++;
        i++;
      }
      i++;
      out += src.slice(start, i).replace(/[^\n]/g, " ");
      continue;
    }
    out += c;
    i++;
  }
  return out;
}

function matchClose(s: string, openIdx: number): number {
  const open = s[openIdx];
  const close = open === "(" ? ")" : open === "{" ? "}" : "]";
  let depth = 0;
  for (let i = openIdx; i < s.length; i++) {
    if (s[i] === open) depth++;
    else if (s[i] === close && --depth === 0) return i;
  }
  return s.length - 1;
}

/** From just after a parameter list: skip a return type (its <...> may hold braces) and return the index of the body's "{" or the "=>" end. */
function findBodyStart(s: string, from: number): { kind: "block" | "expr"; at: number } {
  let angle = 0;
  for (let j = from; j < s.length; j++) {
    const ch = s[j];
    if (ch === "=" && s[j + 1] === ">") {
      let k = j + 2;
      while (/\s/.test(s[k] ?? "")) k++;
      return s[k] === "{" ? { kind: "block", at: k } : { kind: "expr", at: k };
    }
    if (ch === "<") angle++;
    else if (ch === ">") angle = Math.max(0, angle - 1);
    else if (ch === "{" && angle === 0) return { kind: "block", at: j };
    else if (ch === ";" && angle === 0) break;
  }
  return { kind: "expr", at: from };
}

function statementEnd(s: string, from: number): number {
  let depth = 0;
  for (let i = from; i < s.length; i++) {
    const c = s[i];
    if (c === "(" || c === "{" || c === "[") depth++;
    else if (c === ")" || c === "}" || c === "]") depth--;
    else if (c === ";" && depth <= 0) return i;
  }
  return s.length;
}

export interface ExportedFunction {
  name: string;
  /** The code of this function ALONE (comments and strings blanked). */
  body: string;
  /** true when the export could not be read as a function (re-export, wrapped value): it is judged by its whole statement. */
  opaque: boolean;
}

export function exportedFunctions(rawSrc: string): ExportedFunction[] {
  const s = blank(rawSrc);
  const found: ExportedFunction[] = [];

  for (const m of s.matchAll(/export\s+(default\s+)?(?:async\s+)?function\s*\*?\s*(\w+)?\s*(?:<[^(]*>)?\s*\(/g)) {
    const paren = m.index! + m[0].length - 1;
    const start = findBodyStart(s, matchClose(s, paren) + 1);
    const end = start.kind === "block" ? matchClose(s, start.at) + 1 : statementEnd(s, start.at);
    found.push({ name: m[1] ? "default" : (m[2] ?? "?"), body: s.slice(start.at, end), opaque: false });
  }

  for (const m of s.matchAll(/export\s+const\s+(\w+)\s*(?::[^=]+)?=\s*/g)) {
    const init = m.index! + m[0].length;
    const rest = s.slice(init);
    const fn = /^(?:async\s+)?function\s*\*?\s*\w*\s*\(/.exec(rest);
    const arrow = /^(?:async\s+)?(?:\(|\w+\s*=>)/.exec(rest);
    if (fn) {
      const paren = init + fn[0].length - 1;
      const start = findBodyStart(s, matchClose(s, paren) + 1);
      const end = start.kind === "block" ? matchClose(s, start.at) + 1 : statementEnd(s, start.at);
      found.push({ name: m[1], body: s.slice(start.at, end), opaque: false });
    } else if (arrow) {
      const open = init + rest.indexOf("(");
      const hasParen = rest[arrow[0].length - 1] === "(";
      const after = hasParen ? matchClose(s, open) + 1 : init + arrow[0].length;
      const start = findBodyStart(s, after);
      const end = start.kind === "block" ? matchClose(s, start.at) + 1 : statementEnd(s, start.at);
      found.push({ name: m[1], body: s.slice(start.at, end), opaque: false });
    } else {
      found.push({ name: m[1], body: s.slice(init, statementEnd(s, init)), opaque: true });
    }
  }

  for (const m of s.matchAll(/export\s+default\s+(?!(?:async\s+)?function\b)/g)) {
    const init = m.index! + m[0].length;
    found.push({ name: "default", body: s.slice(init, statementEnd(s, init)), opaque: true });
  }
  return found;
}

/** `export { a }` / `export * from` hide the function from this scan. */
export function hasIndirectExports(rawSrc: string): boolean {
  const s = blank(rawSrc);
  return /export\s*\{/.test(s) || /export\s*\*/.test(s);
}

export function startsWithUseServer(rawSrc: string): boolean {
  // A comment is skipped only as a WHOLE line (or a whole block): a comment that merely mentions "use server" is not the directive.
  return /^\s*(?:(?:\/\/[^\n]*(?:\n|$)|\/\*[\s\S]*?\*\/)\s*)*["']use server["']/.test(rawSrc);
}

/** A "use server" inside a function of a file that is not itself an actions file. */
export function hasInlineUseServer(rawSrc: string): boolean {
  if (startsWithUseServer(rawSrc)) return false;
  return /["']use server["']/.test(blankKeepDirectives(rawSrc));
}
function blankKeepDirectives(src: string): string {
  // like blank(), but string literals that are exactly a directive stay visible
  return src.replace(/\/\/[^\n]*|\/\*[\s\S]*?\*\//g, (c) => c.replace(/[^\n]/g, " "));
}

const checks = (body: string) => SESSION_CHECK.test(body);

export function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    if (name === "__tests__" || name === "node_modules") return [];
    const full = path.join(dir, name);
    return statSync(full).isDirectory() ? walk(full) : [full];
  });
}

/** app/(app)/home/page.tsx -> /home ; route groups "(x)" are not part of the URL. */
export function urlOf(appDir: string, file: string): string {
  const rel = path.relative(appDir, path.dirname(file)).split(path.sep).filter((seg) => seg && !/^\(.*\)$/.test(seg));
  return "/" + rel.join("/");
}

const PAGE_FILE = /(?:^|\/)page\.(?:tsx?|jsx?|mjs|cjs)$/;
const ROUTE_FILE = /(?:^|\/)route\.(?:tsx?|jsx?|mjs|cjs)$/;
const SOURCE_FILE = /\.(?:tsx?|jsx?|mjs|cjs)$/;
export const isPageFile = (f: string) => PAGE_FILE.test(f.split(path.sep).join("/"));
export const isRouteFile = (f: string) => ROUTE_FILE.test(f.split(path.sep).join("/"));

/** Every problem found in an app folder, as readable lines. Empty means clean. */
export function findAccessProblems(appDir: string): string[] {
  const problems: string[] = [];
  const files = walk(appDir).filter((f) => SOURCE_FILE.test(f));
  const rel = (f: string) => path.relative(appDir, f).split(path.sep).join("/");

  for (const file of files) {
    const src = readFileSync(file, "utf8");
    const url = urlOf(appDir, file);
    const where = rel(file);

    if (hasInlineUseServer(src)) {
      problems.push(`${where}: has an inline use-server function; put server actions in an actions file so they can be checked`);
    }

    if (isPageFile(file) && classifyPath(url) !== "public") {
      const inApp = where.split("/")[0] === "(app)";
      if (!inApp) problems.push(`${where}: ${url} is private, so its page must live under app/(app)/`);
      if (hasIndirectExports(src)) problems.push(`${where}: re-exports hide the page function; export it directly`);
      const page = exportedFunctions(src).find((f) => f.name === "default");
      if (!page) problems.push(`${where}: no default page function found`);
      else if (!checks(page.body)) problems.push(`${where}: the page itself must call requirePageUser() (a layout alone is not re-run on every navigation)`);
    }

    // A route handler that is open to callers without a session: it must be one of the named kinds, and a secret-guarded one must run its
    // check FIRST in every method and return the refusal. (A handler that only calls the check and drops the answer is not guarded.)
    if (isRouteFile(file) && classifyPath(url) === "public") {
      if (hasIndirectExports(src)) problems.push(`${where}: re-exports hide the handlers; export each method directly`);
      const handlers = exportedFunctions(src).filter((f) => (HANDLER_METHODS as readonly string[]).includes(f.name));
      if (handlers.length === 0) problems.push(`${where}: no GET/POST/... handler found`);
      const secretCheck = SECRET_GUARDED_ROUTES[url];
      if (secretCheck) {
        for (const h of handlers) {
          const at = h.body.search(secretCheck);
          if (at < 0) {
            problems.push(`${where}: ${h.name} on ${url} must call its secret check itself (${secretCheck.source})`);
            continue;
          }
          if (/\bawait\b|createServiceRoleClient|createClient|\bfetch\s*\(|\bsupabase\b/.test(h.body.slice(0, at))) {
            problems.push(`${where}: ${h.name} on ${url} must run its secret check FIRST, before it awaits or opens a database client`);
          }
          const after = h.body.slice(at).replace(/^[^;]*;/, "");
          if (!/^\s*if\s*\([^)]*\)\s*(?:\{\s*)?return\b/.test(after)) {
            problems.push(`${where}: ${h.name} on ${url} must return the refusal of its secret check (\`if (denied) return denied;\`)`);
          }
        }
      } else if (OPEN_STATUS_ROUTES.includes(url)) {
        // The health address says only that the app is up: no request, no settings, no database, no other import, no await.
        for (const h of handlers) {
          if (h.name !== "GET") problems.push(`${where}: ${url} may only answer GET (found ${h.name})`);
          if (/\bprocess\b|\benv\b|\bheaders\s*\(|\.headers\b|\bcookies\b|\brequest\b|\bawait\b|createClient|createServiceRoleClient|\bfetch\s*\(|\bsupabase\b/i.test(h.body)) {
            problems.push(`${where}: ${h.name} on ${url} must not read settings, the request or a database; it only says the app is up`);
          }
        }
        const imported = [...src.matchAll(/\bfrom\s*["']([^"']+)["']|^\s*import\s*["']([^"']+)["']/gm)].map((m) => m[1] ?? m[2]);
        if (imported.some((spec) => spec !== "next/server") || /\bimport\s*\(|\brequire\s*\(/.test(blank(src))) {
          problems.push(`${where}: ${url} may import nothing but next/server`);
        }
      } else if (OAUTH_ROUTES.includes(url)) {
        problems.push(...oauthRouteProblems(where, url, src, handlers));
      } else if (PHONE_ROUTES.includes(url)) {
        problems.push(...phoneRouteProblems(where, url, handlers));
      } else if (!SESSION_CREATING_ROUTES.includes(url)) {
        problems.push(`${where}: ${url} is open without a session but is not one of the named kinds in route-access.ts`);
      }
    }

    if (isRouteFile(file) && classifyPath(url) !== "public") {
      if (hasIndirectExports(src)) problems.push(`${where}: re-exports hide the handlers; export each method directly`);
      const handlers = exportedFunctions(src).filter((f) => (HANDLER_METHODS as readonly string[]).includes(f.name));
      if (handlers.length === 0) problems.push(`${where}: no GET/POST/... handler found`);
      for (const h of handlers) {
        if (!checks(h.body)) problems.push(`${where}: ${h.name} must call requireUser() or getAuthedUser() itself`);
      }
    }

    if (startsWithUseServer(src)) {
      const open = ACTIONS_WITHOUT_SESSION_CHECK[where] ?? [];
      if (hasIndirectExports(src)) problems.push(`${where}: re-exports hide the actions; export each one directly`);
      const actions = exportedFunctions(src);
      if (actions.length === 0) problems.push(`${where}: no exported action found`);
      for (const a of actions) {
        if (open.includes(a.name)) continue;
        if (!checks(a.body)) problems.push(`${where}: action ${a.name} must check the session itself (or be named in ACTIONS_WITHOUT_SESSION_CHECK)`);
      }
    }

    if (/(?:^|\/)layout\.(?:tsx?|jsx?)$/.test(where) && where === "(app)/layout.tsx") {
      const layout = exportedFunctions(src).find((f) => f.name === "default");
      if (!layout || !checks(layout.body)) problems.push(`${where}: the (app) layout must check the session`);
    }
  }
  return problems;
}

/** The first statement of every connector handler: while the connector is off it answers "not found" and does nothing else. */
const CONNECTOR_GATE = /^\s*\{\s*if\s*\(\s*!\s*connectorEnabled\s*\(\s*\)\s*\)\s*return\s+connectorOffResponse\s*\(\s*\)\s*;/;

/**
 * The phone's door (PHONE_ROUTES): every handler reads the bearer token FIRST (before it awaits or opens a client) and returns the
 * refusal when there is none, then runs inside runAsPhone and checks the person itself (getAuthedUser / requireUser).
 */
export function phoneRouteProblems(where: string, url: string, handlers: ExportedFunction[]): string[] {
  const problems: string[] = [];
  for (const h of handlers) {
    const at = h.body.search(/\bbearerToken\s*\(/);
    if (at < 0) {
      problems.push(`${where}: ${h.name} on ${url} must read the bearer token itself (bearerToken)`);
      continue;
    }
    if (/\bawait\b|createServiceRoleClient|createClient|\bfetch\s*\(|\bsupabase\b/.test(h.body.slice(0, at))) {
      problems.push(`${where}: ${h.name} on ${url} must read the bearer token FIRST, before it awaits or opens a database client`);
    }
    const after = h.body.slice(at).replace(/^[^;]*;/, "");
    if (!/^\s*if\s*\(\s*!\s*\w+\s*\)\s*(?:\{\s*)?return\b/.test(after)) {
      problems.push(`${where}: ${h.name} on ${url} must return the refusal when there is no token (\`if (!token) return ...;\`)`);
    }
    if (!/\brunAsPhone\s*\(/.test(h.body)) problems.push(`${where}: ${h.name} on ${url} must run inside runAsPhone`);
    if (!SESSION_CHECK.test(h.body)) problems.push(`${where}: ${h.name} on ${url} must check the person itself (getAuthedUser or requireUser)`);
  }
  return problems;
}

/**
 * The AI connector's open routes (OAUTH_ROUTES in route-access.ts), one wall each:
 *  - discovery documents (/.well-known/...): GET (and a plain OPTIONS) only, read no cookie, no database, no session;
 *  - register, token: POST only, read no cookie and no person's session, and count failed tries (token) / hash the address (register);
 *  - authorize: GET and POST, reads the cookie session itself, and POST checks it came from this site BEFORE it reads the form.
 * Every handler (except a discovery OPTIONS) starts with the "is the connector on?" gate.
 */
function oauthRouteProblems(where: string, url: string, rawSrc: string, handlers: ExportedFunction[]): string[] {
  const problems: string[] = [];
  const code = blank(rawSrc);
  const kind = url.startsWith("/.well-known/") ? "discovery" : url === "/api/mcp" ? "bearer" : url.endsWith("/authorize") ? "consent" : "machine";
  const allowed: readonly string[] = kind === "discovery" ? ["GET", "OPTIONS"] : kind === "consent" ? ["GET", "POST"] : kind === "bearer" ? ["GET", "POST", "DELETE"] : ["POST"];

  for (const h of handlers) {
    if (!allowed.includes(h.name)) problems.push(`${where}: ${url} may only answer ${allowed.join("/")} (found ${h.name})`);
    if (kind === "discovery" && h.name === "OPTIONS") continue;
    if (!CONNECTOR_GATE.test(h.body)) {
      problems.push(`${where}: ${h.name} on ${url} must start with \`if (!connectorEnabled()) return connectorOffResponse();\``);
    }
  }

  const imported = [...rawSrc.matchAll(/\bfrom\s*["']([^"']+)["']/g)].map((m) => m[1]);
  if (kind === "discovery") {
    if (/createClient|createServiceRoleClient|\bcookies\b|\bheaders\s*\(|\bsupabase\b|getAuthedUser|requireUser/.test(code)) {
      problems.push(`${where}: ${url} is a static document: it must not touch a database, a cookie or a session`);
    }
  } else if (kind === "bearer") {
    // the entry address: a bearer token is its only way in, through the one verified path (verify, active person, sign)
    if (/\bcookies\b|getAuthedUser|requireUser|requirePageUser/.test(code) || imported.some((spec) => /lib\/supabase\/(server|auth)$/.test(spec))) {
      problems.push(`${where}: ${url} is called by an outside app: it must not read a cookie or a person's session`);
    }
    if (!/\bactAsTokenOwner\s*\(/.test(code)) problems.push(`${where}: ${url} must authenticate through actAsTokenOwner (verify, active person, sign)`);
    if (!/\bnoteAuthFailure\s*\(/.test(code)) problems.push(`${where}: ${url} must keep its failed-try limit (noteAuthFailure)`);
    if (/\bmintSessionJwt\b|\bbuildUserScopedClient\b/.test(code)) problems.push(`${where}: ${url} must not sign a session itself`);
  } else if (kind === "machine") {
    if (/\bcookies\b|getAuthedUser|requireUser|requirePageUser/.test(code) || imported.some((spec) => /lib\/supabase\/(server|auth)$/.test(spec))) {
      problems.push(`${where}: ${url} is called by an outside app: it must not read a cookie or a person's session`);
    }
    const needed = url.endsWith("/token") ? /\bnoteAuthFailure\s*\(/ : /\b(?:hashRegistrationIp|requestIpHash)\s*\(/;
    if (!needed.test(code)) problems.push(`${where}: ${url} must keep its limit (${needed.source})`);
  } else {
    if (!/\bgetAuthedUser\s*\(/.test(code)) problems.push(`${where}: ${url} must read the person's cookie session itself (getAuthedUser)`);
    const post = handlers.find((h) => h.name === "POST");
    if (post) {
      const same = post.body.search(/\bisSameOriginRequest\s*\(/);
      const form = post.body.search(/\bformData\s*\(/);
      if (same < 0) problems.push(`${where}: POST on ${url} must check isSameOriginRequest`);
      else if (form >= 0 && form < same) problems.push(`${where}: POST on ${url} must check isSameOriginRequest BEFORE it reads the form`);
    }
  }
  return problems;
}

/**
 * Route handlers that may use the RLS-bypassing client, by path: only machine routes that are guarded by their own secret
 * (see SECRET_GUARDED_ROUTES in route-access.ts). The processing route reads and advances every person's jobs, which no
 * signed-in client could.
 */
export const SERVICE_ROLE_ROUTE_FILES: readonly string[] = [
  ...Object.keys(SECRET_GUARDED_ROUTES),
  "/api/mcp/oauth/register",
  "/api/mcp/oauth/token",
  "/api/mcp/oauth/authorize",
  "/api/mcp",
].map((url) => `app${url}/route.ts`);

/** Files that import the RLS-bypassing client from user-facing code (app/ or components/), except the named secret-guarded route files. */
export function findServiceRoleImports(dirs: string[], allowedFiles: readonly string[] = []): string[] {
  const posix = (f: string) => f.split(path.sep).join("/");
  return dirs
    .flatMap(walk)
    .filter((f) => SOURCE_FILE.test(f))
    .filter((f) => /supabase\/service-role/.test(readFileSync(f, "utf8")))
    .filter((f) => !allowedFiles.some((a) => posix(f).endsWith("/" + a)));
}

/**
 * Files outside app/ that hold a "use server" (a whole actions file, or one inline in a function). The access scan above
 * only reads app/, so a server action put in components/ or lib/ would be a public endpoint that nothing checks: keep them out.
 */
export function findUseServerOutsideApp(dirs: string[]): string[] {
  return dirs
    .flatMap(walk)
    .filter((f) => SOURCE_FILE.test(f))
    .filter((f) => {
      const src = readFileSync(f, "utf8");
      return startsWithUseServer(src) || hasInlineUseServer(src);
    });
}

// ---- account deletion ------------------------------------------------------------------------------------------------------------
/** The ONE file that may use the server key to delete an account, and the ONE file that may call it. Paths are from the repo root. */
export const ACCOUNT_SERVER_FILE = "lib/account/delete-account-server.ts";
export const ACCOUNT_ACTION_FILE = "app/(app)/settings/account-actions.ts";
/** The connector's "is this person still active?" check: the only other file that may touch the auth service's admin interface, and only its getUserById read. */
export const ACTIVE_USER_FILE = "lib/mcp/active-user.ts";

/**
 * Keeps account deletion small and tied to the session. Reads app/, components/ and lib/ (tests excluded) under `root` and names:
 *  - any file other than the action file that calls or imports the server-key module (accountServerOps),
 *  - an action that passes anything but the session's own id (`user.id`, from getAuthedUser()) to it,
 *  - an action with a parameter that could carry an id (only `_prev` and `form` are allowed),
 *  - any other file that calls purge_user_data or the auth service's admin interface (lib/mcp/active-user.ts may call getUserById and nothing else of it),
 *  - a server-key module that does not start with `import "server-only"`, or another file in lib/account/ that touches the server key.
 */
export function findAccountDeletionProblems(root: string): string[] {
  const problems: string[] = [];
  const posix = (f: string) => path.relative(root, f).split(path.sep).join("/");
  const files = ["app", "components", "lib"]
    .flatMap((d) => {
      try {
        return walk(path.join(root, d));
      } catch {
        return [];
      }
    })
    .filter((f) => SOURCE_FILE.test(f) && !/\.test\.[tj]sx?$/.test(f) && !/\.itest\.[tj]sx?$/.test(f));

  for (const file of files) {
    const rel = posix(file);
    if (rel === "lib/auth/source-guards.ts") continue;
    const raw = readFileSync(file, "utf8");
    const code = blank(raw);

    if (rel !== ACCOUNT_SERVER_FILE) {
      if (/\baccountServerOps\s*\(/.test(code) && rel !== ACCOUNT_ACTION_FILE) problems.push(`${rel}: only ${ACCOUNT_ACTION_FILE} may call accountServerOps`);
      if (/delete-account-server/.test(stripComments(raw)) && rel !== ACCOUNT_ACTION_FILE) problems.push(`${rel}: only ${ACCOUNT_ACTION_FILE} may import the account server-key module`);
      if (/\.rpc\(\s*["'`]purge_user_data["'`]/.test(stripComments(raw))) problems.push(`${rel}: purge_user_data may only be called from ${ACCOUNT_SERVER_FILE}`);
      if (rel === ACTIVE_USER_FILE) {
        // the connector's "is this person still active?" check: ONE read (getUserById) and nothing else of the admin interface
        const uses = [...code.matchAll(/\.auth\.admin\.(\w+)|\badmin\.(\w+)/g)].map((m) => m[1] ?? m[2]);
        if (uses.some((name) => name !== "getUserById")) problems.push(`${rel}: may use only auth.admin.getUserById, nothing else of the auth service's admin interface`);
      } else if (/\.auth\.admin\b|\badmin\.(?:deleteUser|signOut|getUserById|listUsers)\b/.test(code)) problems.push(`${rel}: the auth service's admin interface may only be used from ${ACCOUNT_SERVER_FILE}`);
      if (rel.startsWith("lib/account/") && /service-role/.test(stripComments(raw))) problems.push(`${rel}: only ${ACCOUNT_SERVER_FILE} in lib/account/ may use the server key`);
    } else if (!/^\s*(?:\/\/[^\n]*\n|\/\*[\s\S]*?\*\/\s*)*import\s+["']server-only["']/.test(raw)) {
      problems.push(`${rel}: must start with import "server-only"`);
    }

    if (rel === ACCOUNT_ACTION_FILE) {
      if (!/\bconst\s+user\s*=\s*await\s+getAuthedUser\s*\(\s*\)/.test(code)) problems.push(`${rel}: the person must come from getAuthedUser() (const user = await getAuthedUser())`);
      const calls = [...code.matchAll(/\baccountServerOps\s*\(/g)];
      if (calls.length !== 1) problems.push(`${rel}: accountServerOps must be called exactly once (found ${calls.length})`);
      for (const m of calls) {
        const open = m.index! + m[0].length - 1;
        const arg = code.slice(open + 1, matchClose(code, open)).trim();
        if (arg !== "user.id") problems.push(`${rel}: accountServerOps must be given exactly user.id (the session's own id), found "${arg}"`);
      }
      const fn = exportedFunctionParams(code, "deleteMyAccount");
      if (fn === null) problems.push(`${rel}: deleteMyAccount not found`);
      else {
        const names = fn.split(",").map((p) => p.trim().split(/[:=\s]/)[0]).filter(Boolean);
        const extra = names.filter((n) => n !== "_prev" && n !== "form");
        if (extra.length > 0) problems.push(`${rel}: deleteMyAccount must take only the form state and the form (found ${extra.join(", ")}): no parameter may carry an id`);
      }
    }
  }
  return problems;
}

/** The source with its comments removed (strings kept). */
function stripComments(raw: string): string {
  return raw.replace(/\/\*[\s\S]*?\*\/|(^|[^:])\/\/[^\n]*/g, "$1");
}

function exportedFunctionParams(code: string, name: string): string | null {
  const m = new RegExp(`export\\s+async\\s+function\\s+${name}\\s*\\(`).exec(code);
  if (!m) return null;
  const open = m.index + m[0].length - 1;
  return code.slice(open + 1, matchClose(code, open));
}

// ---- the server key's name -------------------------------------------------------------------------------------------------------
/** The setting that holds the RLS-bypassing key. Its NAME may appear in exactly one source file, the example settings file, and tests that set it. */
export const SERVICE_ROLE_KEY_NAME = "SUPABASE_SERVICE_ROLE_KEY";
/**
 * Paths from the repo root that may name the server key: the one module that reads it, the example settings file, this guard itself, and
 * (card 13a) the settings check, which must name the setting to say it is missing and only looks at its SHAPE (never uses or prints it),
 * and the setup guide, which lists the setting by name for a person.
 */
export const SERVICE_ROLE_KEY_NAME_ALLOWED: readonly string[] = ["lib/supabase/service-role.ts", ".env.example", "lib/auth/source-guards.ts", "lib/config/settings-check.ts", "docs/SETUP.md"];
const KEY_SCAN_SKIP_DIRS = new Set(["node_modules", ".next", ".git", ".claude", ".agent-team", "coverage", "dist", "build", "out"]);
const KEY_SCAN_TEXT_FILE = /(?:\.(?:tsx?|jsx?|mjs|cjs|json|md|mdx|sh|sql|ya?ml|toml|env|txt|py|css|html)|(?:^|\/)\.env[^/]*)$/;
/**
 * The private settings files a developer's computer holds and git ignores (.env, .env.local, .env.<name>.local): they legitimately hold
 * the key, and they are never read here (skipped before any file is opened). Any OTHER .env* file (.env.production, .env.example copies
 * in other folders, ...) is treated like every other file. Only the NAME is ever looked for: no value is read into a result or printed.
 */
const isPrivateSettingsFile = (rel: string) => /(?:^|\/)\.env(?:\.local|\..+\.local)?$/.test(rel);
const isTestFile = (rel: string) => /(?:^|\/)__tests__\//.test(rel) || /\.(?:test|itest)\.[tj]sx?$/.test(rel);

/**
 * Files that write the server key's setting name anywhere (code, comments, scripts, docs), other than the allowed ones. A file that
 * only needs a server-side client must call createServiceRoleClient() from lib/supabase/service-role.ts, never read the key itself:
 * the name turning up elsewhere is how a second reader of the key (or a copy of it) would start. Test files may set it (a test has to
 * give the client something to read), so `*.test.*`, `*.itest.*` and `__tests__/` are not looked at.
 */
export function findServiceRoleKeyNameUses(root: string): string[] {
  const found: string[] = [];
  const visit = (dir: string) => {
    for (const name of readdirSync(dir)) {
      const full = path.join(dir, name);
      const st = statSync(full);
      if (st.isDirectory()) {
        if (!KEY_SCAN_SKIP_DIRS.has(name)) visit(full);
        continue;
      }
      const rel = path.relative(root, full).split(path.sep).join("/");
      if (!KEY_SCAN_TEXT_FILE.test(rel) || isPrivateSettingsFile(rel) || isTestFile(rel) || SERVICE_ROLE_KEY_NAME_ALLOWED.includes(rel) || st.size > 2_000_000) continue;
      if (readFileSync(full, "utf8").includes(SERVICE_ROLE_KEY_NAME)) found.push(rel);
    }
  };
  visit(root);
  return found.sort();
}

// ---- the connector's session signer -----------------------------------------------------------------------------------------------
/** The ONE file that may import the session signer (lib/mcp/session.ts): it verifies the token and the person first. Paths are from the repo root. */
export const SESSION_SIGNER_USER_FILE = "lib/mcp/act-as.ts";

/**
 * `mintSessionJwt` signs a login for whatever id it is given and skips every check the auth service would have made, so a file that imports
 * it can act as anyone. Names every file under app/, components/ and lib/ (tests excluded) other than the signer's own file and
 * lib/mcp/act-as.ts that imports the session module (`./session` in lib/mcp, or `@/lib/mcp/session` anywhere).
 */
export function findSessionSignerImports(root: string): string[] {
  const posix = (f: string) => path.relative(root, f).split(path.sep).join("/");
  const problems: string[] = [];
  const files = ["app", "components", "lib"]
    .flatMap((d) => {
      try {
        return walk(path.join(root, d));
      } catch {
        return [];
      }
    })
    .filter((f) => SOURCE_FILE.test(f) && !/\.test\.[tj]sx?$/.test(f) && !/\.itest\.[tj]sx?$/.test(f));
  for (const file of files) {
    const rel = posix(file);
    if (rel === "lib/mcp/session.ts" || rel === SESSION_SIGNER_USER_FILE || rel === "lib/auth/source-guards.ts") continue;
    const raw = readFileSync(file, "utf8");
    const imports = [...stripComments(raw).matchAll(/\bfrom\s*["']([^"']+)["']|\bimport\s*\(\s*["']([^"']+)["']\s*\)|\brequire\s*\(\s*["']([^"']+)["']\s*\)/g)].map((m) => m[1] ?? m[2] ?? m[3]);
    const resolves = (spec: string) => {
      const at = spec.startsWith(".") ? path.posix.normalize(path.posix.join(path.posix.dirname(rel), spec)) : spec.startsWith("@/") ? spec.slice(2) : spec;
      return at.replace(/\.[tj]sx?$/, "") === "lib/mcp/session";
    };
    if (imports.some(resolves)) problems.push(`${rel}: only ${SESSION_SIGNER_USER_FILE} may import the session signer (lib/mcp/session.ts); use actAsTokenOwner`);
  }
  return problems;
}
