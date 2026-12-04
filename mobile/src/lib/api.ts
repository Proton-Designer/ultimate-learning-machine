// The phone's one way to the web server (POST /api/phone): it runs one of the web's OWN actions as the signed-in person, for the jobs
// that need the server (AI, key storage). The person's access token goes with each call; nothing sent here is kept or logged on the phone.
import { UNAVAILABLE_DIGEST } from "@/lib/supabase/availability";

import { WEB_URL } from "./config";
import { supabase } from "./supabase";

/** No result came back. status: 0 = no answer (no connection, or too long), 401 = signed out, 503 = the server can't be reached, else its refusal. */
export class PhoneError extends Error {
  readonly status: number;
  /** Set where the web's runSave should say "can't be reached" (data/save.ts). */
  readonly digest?: string;
  constructor(message: string, status: number) {
    super(message);
    this.name = "PhoneError";
    this.status = status;
    if (status === 0 || status === 503) this.digest = UNAVAILABLE_DIGEST;
  }
}

const NO_ANSWER = "ULM can't be reached right now. Wait a moment and try again.";
const SIGNED_OUT = "Not signed in.";

/** The action's own answer (`result`). Anything else throws a PhoneError. */
export async function phoneAction<T>(action: string, args: unknown[] = [], opts: { timeoutMs?: number } = {}): Promise<T> {
  const { data } = await supabase.auth.getSession();
  const token = data.session?.access_token;
  if (!token) throw new PhoneError(SIGNED_OUT, 401);
  let res: Response;
  try {
    res = await fetch(`${WEB_URL}/api/phone`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ action, args }),
      // a hung request gives up instead of spinning for as long as the phone lets it (AI work takes long)
      signal: AbortSignal.timeout(opts.timeoutMs ?? 60_000),
    });
  } catch {
    throw new PhoneError(NO_ANSWER, 0);
  }
  const json = (await res.json().catch(() => null)) as { ok?: boolean; result?: T; error?: string } | null;
  if (!res.ok || json?.ok !== true) throw new PhoneError(json?.error ?? "Something went wrong. Try again.", res.status);
  return json.result as T;
}
