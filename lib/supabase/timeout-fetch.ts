/**
 * A fetch for the server's Supabase clients that gives up on a call that never answers, so a stopped database or auth service ends
 * with an error instead of a hang (P8, P9). Two limits: the auth service (token check, refresh) is quick, the database a bit slower.
 * Storage is exempt on purpose: uploads of big books are slow and working, and must never be cut off. The clock stops as soon as the
 * answer starts, so a slow body read is not cut either. The caller's own abort signal still works.
 */
export const AUTH_TIMEOUT_MS = 8_000;
export const REST_TIMEOUT_MS = 20_000;

type FetchFn = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;

function urlOf(input: RequestInfo | URL): string {
  if (typeof input === "string") return input;
  if (input instanceof URL) return input.href;
  return input.url;
}

export function createTimeoutFetch(base: FetchFn, limits: { authMs: number; restMs: number }): FetchFn {
  return async (input, init) => {
    const url = urlOf(input);
    if (url.includes("/storage/v1/")) return base(input, init);

    const ms = url.includes("/auth/v1/") ? limits.authMs : limits.restMs;
    const controller = new AbortController();
    const own = init?.signal ?? (input instanceof Request ? input.signal : undefined);
    const onOwnAbort = () => controller.abort(own?.reason);
    if (own?.aborted) controller.abort(own.reason);
    else own?.addEventListener("abort", onOwnAbort, { once: true });

    const timer = setTimeout(() => {
      const e = new Error(`The service did not answer within ${Math.round(ms / 1000)} seconds`);
      e.name = "TimeoutError";
      controller.abort(e);
    }, ms);
    try {
      return await base(input, { ...init, signal: controller.signal });
    } finally {
      clearTimeout(timer);
      own?.removeEventListener("abort", onOwnAbort);
    }
  };
}

/** Looks up the global fetch at call time, so the local-stack preload and tests can still replace it. */
export const timeoutFetch: FetchFn = createTimeoutFetch((input, init) => fetch(input, init), { authMs: AUTH_TIMEOUT_MS, restMs: REST_TIMEOUT_MS });
