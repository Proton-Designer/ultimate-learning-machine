/**
 * The settings check: looks at the settings (environment variables) the app needs and says, by NAME, which are missing or badly shaped.
 *
 * It NEVER prints a value or any piece of one, not even its length or its first characters: a problem is a name plus one fixed phrase
 * from PROBLEM_TEXT. The input is only read, never written. Self-contained on purpose (no imports) so that the start-up hook and the
 * command line script (scripts/check-settings.ts) can both load it without the rest of the app.
 */

export type ProblemKind = "missing" | "has_spaces" | "too_short" | "not_a_web_address" | "not_a_whole_number" | "must_be_true_or_false" | "same_as_another" | "looks_like_a_placeholder" | "not_a_push_key" | "not_mailto_or_https" | "not_the_app_address";

export interface SettingProblem {
  name: string;
  kind: ProblemKind;
  /** For "same_as_another": the NAME of the other setting. Never a value. */
  other?: string;
}

/** The only sentences the check ever writes about a problem. No value goes into any of them. */
export const PROBLEM_TEXT: Readonly<Record<ProblemKind, string>> = {
  missing: "is missing",
  has_spaces: "has a space or a line break in it (check for an extra one at the start or end)",
  too_short: "is too short",
  not_a_web_address: "is not a web address starting with http:// or https://",
  not_a_whole_number: "must be a whole number above zero",
  must_be_true_or_false: "must be exactly true or false",
  same_as_another: "must not be the same as",
  looks_like_a_placeholder: "still looks like the example text from the template",
  not_a_push_key: "does not look like a web push key (20 to 200 letters, digits, - or _)",
  not_mailto_or_https: "must be a mailto: address or an https:// address",
  not_the_app_address: "must be the app's own https address with nothing after the host name (like https://ulm.example.com)",
};

export const KEY_MIN_LENGTH = 20;
export const SECRET_MIN_LENGTH = 32;

type Env = Readonly<Record<string, string | undefined>>;

const URL_SETTING = "NEXT_PUBLIC_SUPABASE_URL";
const ANON_KEY = "NEXT_PUBLIC_SUPABASE_ANON_KEY";
const SERVICE_KEY = "SUPABASE_SERVICE_ROLE_KEY";
const ENCRYPTION_SECRET = "API_KEY_ENCRYPTION_SECRET";
const INGESTION_SECRET = "SELF_MASTERY_INGESTION_SECRET";
const VAPID_PUBLIC = "NEXT_PUBLIC_VAPID_PUBLIC_KEY";
const VAPID_PRIVATE = "VAPID_PRIVATE_KEY";
const VAPID_SUBJECT = "VAPID_SUBJECT";
const CRON_SECRET = "CRON_SECRET";
const CONNECTOR_SWITCH = "ULM_CONNECTOR_ENABLED";
const PUBLIC_URL = "ULM_PUBLIC_URL";
const SIGNING_KEY = "SUPABASE_LEGACY_JWT_SECRET";

/** Names of the settings the app cannot run properly without. */
export const REQUIRED_SETTINGS: readonly string[] = [URL_SETTING, ANON_KEY, SERVICE_KEY, ENCRYPTION_SECRET, INGESTION_SECRET];
/** Names of settings that may be left out, but must be well formed when present. */
export const OPTIONAL_SETTINGS: readonly string[] = [
  "BOOK_MAX_UPLOAD_BYTES",
  "SELF_MASTERY_INGESTION_CONCURRENCY",
  "SELF_MASTERY_GC_BOOK_PDF",
  VAPID_PUBLIC,
  VAPID_PRIVATE,
  VAPID_SUBJECT,
  CRON_SECRET,
  CONNECTOR_SWITCH,
  PUBLIC_URL,
  SIGNING_KEY,
];
/** The three settings of the AI connector: the switch, the app's own public address, and the key that signs the short session the connector uses. */
export const CONNECTOR_GROUP: readonly string[] = [CONNECTOR_SWITCH, PUBLIC_URL, SIGNING_KEY];
/** The three web push (VAPID) settings: all set or all empty. Same shape rules as lib/notifications/vapid.ts. */
export const VAPID_SETTINGS: readonly string[] = [VAPID_PUBLIC, VAPID_PRIVATE, VAPID_SUBJECT];
const PUSH_KEY_SHAPE = /^[A-Za-z0-9_-]{20,200}$/;

// Words that show a value was copied from the template and never replaced. Compared with the whole value, lower-cased.
const PLACEHOLDERS = new Set(["changeme", "change-me", "change_me", "replace-me", "replace_me", "your-key-here", "your_key_here", "xxx", "todo", "secret", "password"]);

function present(env: Env, name: string): string | null {
  const v = env[name];
  return v === undefined || v === "" ? null : v;
}

/** Checks one required text setting. Returns the first problem found for it, or null. */
function checkText(env: Env, name: string, minLength: number): SettingProblem | null {
  const v = present(env, name);
  if (v === null) return { name, kind: "missing" };
  if (/\s/.test(v)) return { name, kind: "has_spaces" };
  if (PLACEHOLDERS.has(v.toLowerCase())) return { name, kind: "looks_like_a_placeholder" };
  if (v.length < minLength) return { name, kind: "too_short" };
  return null;
}

function checkUrl(env: Env, name: string): SettingProblem | null {
  const v = present(env, name);
  if (v === null) return { name, kind: "missing" };
  if (/\s/.test(v)) return { name, kind: "has_spaces" };
  try {
    const u = new URL(v);
    if (u.protocol !== "http:" && u.protocol !== "https:") return { name, kind: "not_a_web_address" };
  } catch {
    return { name, kind: "not_a_web_address" };
  }
  return null;
}

/** An optional setting that is set to an empty text counts as badly shaped: the app would read it as zero. */
function checkOptionalNumber(env: Env, name: string): SettingProblem | null {
  const v = env[name];
  if (v === undefined) return null;
  if (!/^[0-9]+$/.test(v) || !Number.isSafeInteger(Number(v)) || Number(v) < 1) return { name, kind: "not_a_whole_number" };
  return null;
}

function checkOptionalBool(env: Env, name: string): SettingProblem | null {
  const v = env[name];
  if (v === undefined) return null;
  if (v !== "true" && v !== "false") return { name, kind: "must_be_true_or_false" };
  return null;
}

/**
 * The web push settings go together. All three empty or missing = push is off, no problem. Any one set = the other two must be set,
 * the two keys must have the shape of a push key and differ from each other, the subject must be a mailto: or https:// address.
 */
function checkVapid(env: Env): SettingProblem[] {
  if (VAPID_SETTINGS.every((n) => present(env, n) === null)) return [];
  const problems: SettingProblem[] = [];
  for (const name of VAPID_SETTINGS) {
    const v = present(env, name);
    if (v === null) problems.push({ name, kind: "missing" });
    else if (/\s/.test(v)) problems.push({ name, kind: "has_spaces" });
    else if ((name === VAPID_PUBLIC || name === VAPID_PRIVATE) && !PUSH_KEY_SHAPE.test(v)) problems.push({ name, kind: "not_a_push_key" });
    else if (name === VAPID_SUBJECT && !/^mailto:[^\s@]+@[^\s@]+$/.test(v) && !/^https:\/\/[^\s]+$/.test(v)) problems.push({ name, kind: "not_mailto_or_https" });
  }
  return problems;
}

const LOOPBACK_HOSTS = new Set(["127.0.0.1", "[::1]", "::1", "localhost"]);

/** The same rule as lib/mcp/public-origin.ts (kept in step by a test): an https address with a host and nothing after it; http only for this computer, outside production. */
function checkAppAddress(env: Env): SettingProblem | null {
  const v = present(env, PUBLIC_URL);
  if (v === null) return { name: PUBLIC_URL, kind: "missing" };
  if (/\s/.test(v)) return { name: PUBLIC_URL, kind: "has_spaces" };
  let url: URL;
  try {
    url = new URL(v);
  } catch {
    return { name: PUBLIC_URL, kind: "not_a_web_address" };
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return { name: PUBLIC_URL, kind: "not_a_web_address" };
  if (url.username || url.password || url.search || url.hash) return { name: PUBLIC_URL, kind: "not_the_app_address" };
  if (url.pathname !== "/" || v.replace(/\/+$/, "").includes("/", v.indexOf("//") + 2)) return { name: PUBLIC_URL, kind: "not_the_app_address" };
  if (!url.hostname) return { name: PUBLIC_URL, kind: "not_the_app_address" };
  if (url.protocol === "https:") return null;
  return LOOPBACK_HOSTS.has(url.hostname) && env.NODE_ENV !== "production" ? null : { name: PUBLIC_URL, kind: "not_the_app_address" };
}

/**
 * The connector: the switch is optional and must be exactly true or false. When it is true the public address and the signing key are
 * required and must be well formed; when it is off or left out they may be left out, but a value that is there must still be well formed.
 */
function checkConnector(env: Env): SettingProblem[] {
  const problems: SettingProblem[] = [];
  const sw = checkOptionalBool(env, CONNECTOR_SWITCH);
  if (sw) problems.push(sw);
  const on = env[CONNECTOR_SWITCH] === "true";
  if (on || present(env, PUBLIC_URL) !== null) {
    const p = checkAppAddress(env);
    if (p) problems.push(p);
  }
  if (on || present(env, SIGNING_KEY) !== null) {
    const p = checkText(env, SIGNING_KEY, SECRET_MIN_LENGTH);
    if (p) problems.push(p);
  }
  return problems;
}

/** CRON_SECRET guards the "cards are due" timer. Left out (or empty) = the timer call is refused; set = it must be a real secret. */
function checkCronSecret(env: Env): SettingProblem | null {
  return present(env, CRON_SECRET) === null ? null : checkText(env, CRON_SECRET, SECRET_MIN_LENGTH);
}

/** Looks at every setting. Pure: no reading of files, no printing, no changing the input. */
export function checkSettings(env: Env): SettingProblem[] {
  const problems: SettingProblem[] = [];
  const add = (p: SettingProblem | null) => {
    if (p) problems.push(p);
  };

  add(checkUrl(env, URL_SETTING));
  add(checkText(env, ANON_KEY, KEY_MIN_LENGTH));
  add(checkText(env, SERVICE_KEY, KEY_MIN_LENGTH));
  add(checkText(env, ENCRYPTION_SECRET, SECRET_MIN_LENGTH));
  add(checkText(env, INGESTION_SECRET, SECRET_MIN_LENGTH));
  add(checkCronSecret(env));
  problems.push(...checkVapid(env));
  problems.push(...checkConnector(env));

  // Two settings that must be different values, judged only when both are otherwise fine.
  const bad = new Set(problems.map((p) => p.name));
  const pairs: [string, string][] = [
    [SERVICE_KEY, ANON_KEY],
    [INGESTION_SECRET, ENCRYPTION_SECRET],
    [CRON_SECRET, INGESTION_SECRET],
    [CRON_SECRET, ENCRYPTION_SECRET],
    [VAPID_PRIVATE, VAPID_PUBLIC],
    [SIGNING_KEY, ENCRYPTION_SECRET],
    [SIGNING_KEY, INGESTION_SECRET],
  ];
  for (const [a, b] of pairs) {
    if (present(env, a) !== null && !bad.has(a) && !bad.has(b) && env[a] === env[b]) problems.push({ name: a, kind: "same_as_another", other: b });
  }

  add(checkOptionalNumber(env, "BOOK_MAX_UPLOAD_BYTES"));
  add(checkOptionalNumber(env, "SELF_MASTERY_INGESTION_CONCURRENCY"));
  add(checkOptionalBool(env, "SELF_MASTERY_GC_BOOK_PDF"));
  return problems;
}

/** One line per problem: the name and a fixed phrase. Safe to print or log. */
export function describeProblems(problems: readonly SettingProblem[]): string[] {
  return problems.map((p) => `${p.name} ${PROBLEM_TEXT[p.kind]}${p.other ? ` ${p.other}` : ""}`);
}

/** The whole report as text. Names and fixed phrases only. */
export function settingsReport(env: Env): { ok: boolean; text: string } {
  const problems = checkSettings(env);
  if (problems.length === 0) return { ok: true, text: "Settings check: all required settings are present and well formed." };
  const lines = describeProblems(problems);
  return { ok: false, text: `Settings check: ${problems.length} problem${problems.length === 1 ? "" : "s"}.\n${lines.map((l) => `  - ${l}`).join("\n")}` };
}
