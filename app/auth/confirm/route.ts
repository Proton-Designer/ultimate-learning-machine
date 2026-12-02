import { NextResponse, type NextRequest } from "next/server";
import type { EmailOtpType } from "@supabase/supabase-js";
import { createClient } from "@/lib/supabase/server";
import { safeNextPath } from "@/lib/auth/safe-next";
import { HOME_PATH, LOGIN_PATH } from "@/lib/auth/route-access";

const ALLOWED_TYPES: readonly EmailOtpType[] = ["signup", "email", "recovery"];

/**
 * Landing page of the emailed links (confirm account, reset password). Public on purpose: it is what creates the session.
 * Only fixed link types are accepted, and the return path must be a same-site path.
 */
export async function GET(request: NextRequest) {
  const { searchParams } = request.nextUrl;
  const tokenHash = searchParams.get("token_hash");
  const type = searchParams.get("type") as EmailOtpType | null;

  const fail = () => {
    const url = request.nextUrl.clone();
    url.pathname = LOGIN_PATH;
    url.search = "";
    url.searchParams.set("link", "invalid");
    return NextResponse.redirect(url);
  };

  if (!tokenHash || !type || !ALLOWED_TYPES.includes(type)) return fail();

  const supabase = await createClient();
  const { error } = await supabase.auth.verifyOtp({ type, token_hash: tokenHash });
  if (error) return fail();

  const fallback = type === "recovery" ? "/reset-password" : HOME_PATH;
  const url = request.nextUrl.clone();
  const target = new URL(safeNextPath(searchParams.get("next")) ?? fallback, request.nextUrl.origin);
  url.pathname = target.pathname;
  url.search = target.search;
  return NextResponse.redirect(url);
}
