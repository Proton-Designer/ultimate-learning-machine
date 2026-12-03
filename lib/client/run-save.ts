import { safeNextPath } from "@/lib/auth/safe-next";
import { UNAVAILABLE_DIGEST } from "@/lib/supabase/availability";
import { LOGIN_PATH } from "@/lib/auth/route-access";

/**
 * Every save and every other action call from a screen goes through here, so none of them can hang for ever or fail without saying why
 * (P8, P13). It never rejects (except to pass on an error the caller named in passThrough): the caller gets "ok" with the value, or a
 * failure with a kind and the words to show.
 *
 *   timeout      no answer within the limit. The save MAY have happened, so the words say "may not have been saved" and the screen must
 *                keep what the person typed. A second try has to be safe (the callers that need it are idempotent: see the notes there).
 *                If the answer arrives after all, onLate tells the screen.
 *   signed_out   the request failed and no session is left in this browser (for example the person signed out in another tab).
 *   unreachable  the server says it cannot reach its own database or auth service.
 *   failed       anything else; the caller's own words.
 *
 * Limits: a normal save 25 s (the server gives up on its database after 20 s, so a stopped database is an error before this fires);
 * work that really takes long (AI) 90 s; uploads of the file itself pass timeoutMs: null and are never cut off.
 */
export const SAVE_TIMEOUT_MS = 25_000;
export const SLOW_SAVE_TIMEOUT_MS = 90_000;
const SESSION_CHECK_MS = 4_000;

export const SAVE_MESSAGES = {
  timeout: "ULM didn't answer in time. This may not have been saved. Check, then try again.",
  signedOut: "You were signed out, so this wasn't saved.",
  unreachable: "ULM can't be reached right now. This may not have been saved. Try again in a moment.",
  failed: "Couldn't save that. Try again.",
} as const;

export type SaveFailure = "timeout" | "signed_out" | "unreachable" | "failed";
export type SaveOutcome<T> = { ok: true; value: T } | { ok: false; failure: SaveFailure; message: string };
export type SaveProblem = { failure: SaveFailure; message: string };

export interface RunSaveOptions<T> {
  /** Milliseconds before giving up; null = never (file uploads). Default SAVE_TIMEOUT_MS. */
  timeoutMs?: number | null;
  /** The words for a plain failure. Default SAVE_MESSAGES.failed. */
  failedMessage?: string;
  /** Called once if a save that already timed out finishes later. */
  onLate?: (outcome: SaveOutcome<T>) => void;
  /** Is a session still stored in this browser? Replaceable for tests. */
  isSignedIn?: () => Promise<boolean>;
  /** Other words for some of the failures (for example "may not have been deleted"). */
  messages?: Partial<Record<"timeout" | "signedOut" | "unreachable", string>>;
  /** An error that is not a failure at all and must go on to the caller as it is (a redirect after a form action succeeded). */
  passThrough?: (error: unknown) => boolean;
}

/** A server action that finished by redirecting (sign-out, account deletion) reports it as an error with this digest; it is a success. */
export function isRedirectError(error: unknown): boolean {
  const digest = typeof error === "object" && error !== null ? (error as { digest?: unknown }).digest : undefined;
  return typeof digest === "string" && digest.startsWith("NEXT_REDIRECT");
}

/** The browser's own copy of the session lives in the cookies, which every tab shares: after a sign-out in another tab it is gone. Unknown is "signed in". */
async function browserHasSession(): Promise<boolean> {
  try {
    const { createClient } = await import("@/lib/supabase/client");
    const { data } = await createClient().auth.getSession();
    return Boolean(data.session);
  } catch {
    return true;
  }
}

async function sessionStillThere(check: () => Promise<boolean>): Promise<boolean> {
  try {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const limit = new Promise<boolean>((resolve) => {
      timer = setTimeout(() => resolve(true), SESSION_CHECK_MS);
    });
    try {
      return await Promise.race([check().catch(() => true), limit]);
    } finally {
      clearTimeout(timer);
    }
  } catch {
    return true;
  }
}

/**
 * "The server could not be reached": the digest the server puts on its own outage error, or what the browser and Next say when the
 * answer is not an answer at all (a network error, or the plain 503 page the proxy sends while the auth service is down).
 */
function isOutageError(error: unknown): boolean {
  return typeof error === "object" && error !== null && (error as { digest?: unknown }).digest === UNAVAILABLE_DIGEST;
}

function looksUnreachable(error: unknown): boolean {
  if (typeof error !== "object" || error === null) return false;
  const e = error as { message?: unknown };
  return typeof e.message === "string" && /unexpected response was received from the server|failed to fetch|networkerror|load failed|network request failed/i.test(e.message);
}

export async function runSave<T>(action: () => Promise<T>, options: RunSaveOptions<T> = {}): Promise<SaveOutcome<T>> {
  const isSignedIn = options.isSignedIn ?? browserHasSession;
  const failedMessage = options.failedMessage ?? SAVE_MESSAGES.failed;
  const timeoutMs = options.timeoutMs === undefined ? SAVE_TIMEOUT_MS : options.timeoutMs;

  const words = { ...SAVE_MESSAGES, ...options.messages };
  const classify = async (error: unknown): Promise<SaveOutcome<T>> => {
    // The server's own outage error is certain. The browser's and Next's wording for "the answer was not an answer" is NOT: the same message
    // comes when the proxy answers a signed-out person's save with the sign-in page. So the session is asked first.
    if (isOutageError(error)) return { ok: false, failure: "unreachable", message: words.unreachable };
    if (!(await sessionStillThere(isSignedIn))) return { ok: false, failure: "signed_out", message: words.signedOut };
    if (looksUnreachable(error)) return { ok: false, failure: "unreachable", message: words.unreachable };
    return { ok: false, failure: "failed", message: failedMessage };
  };

  let timedOut = false;
  const settled: Promise<SaveOutcome<T>> = (async () => {
    try {
      return { ok: true, value: await action() } as SaveOutcome<T>;
    } catch (e) {
      if (options.passThrough?.(e)) throw e;
      return classify(e);
    }
  })();
  settled.then(
    (outcome) => {
      if (timedOut) options.onLate?.(outcome);
    },
    () => undefined, // a pass-through error reaches the caller through the race below, or is moot once the save timed out
  );

  if (timeoutMs === null) return settled;

  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<SaveOutcome<T>>((resolve) => {
    timer = setTimeout(() => {
      timedOut = true;
      resolve({ ok: false, failure: "timeout", message: words.timeout });
    }, timeoutMs);
  });
  try {
    return await Promise.race([settled, timeout]);
  } finally {
    clearTimeout(timer);
  }
}

/** The sign-in page for a person who was signed out mid-task, bringing them back to where they were. Only same-site paths survive. */
export function signInHref(current: string): string {
  const next = safeNextPath(current);
  if (!next || next === LOGIN_PATH || next.startsWith(`${LOGIN_PATH}?`)) return LOGIN_PATH;
  return `${LOGIN_PATH}?next=${encodeURIComponent(next)}`;
}
