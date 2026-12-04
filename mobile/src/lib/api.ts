import { WEB_URL } from "./config";
import { supabase } from "./supabase";

/** Calls a phone route on the web app as the signed-in user (their access token, never a stored secret). */
export async function api<T>(path: string, body?: unknown): Promise<{ ok: true; data: T } | { ok: false; error: string }> {
  const { data } = await supabase.auth.getSession();
  const token = data.session?.access_token;
  if (!token) return { ok: false, error: "You're signed out. Sign in again." };
  try {
    const res = await fetch(`${WEB_URL}${path}`, {
      method: body === undefined ? "GET" : "POST",
      headers: { Authorization: `Bearer ${token}`, ...(body === undefined ? {} : { "Content-Type": "application/json" }) },
      body: body === undefined ? undefined : JSON.stringify(body),
      // a hung request gives up after 30 s instead of spinning for as long as the phone lets it
      signal: AbortSignal.timeout(30_000),
    });
    const json = (await res.json().catch(() => null)) as { error?: string } | null;
    if (!res.ok) return { ok: false, error: json?.error ?? "Something went wrong. Try again." };
    return { ok: true, data: json as T };
  } catch {
    return { ok: false, error: "No connection. Try again when you're online." };
  }
}
