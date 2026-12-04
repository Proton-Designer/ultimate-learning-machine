import { NextResponse, type NextRequest } from "next/server";
import { getAuthedUser } from "@/lib/supabase/auth";
import { ServiceUnavailableError } from "@/lib/supabase/availability";
import { bearerToken, CONNECTOR_CLAIM, runAsPhone } from "@/lib/supabase/phone-token";
import { getApiKeyStatuses, removeApiKey, saveApiKey, testStoredKey } from "@/app/(app)/settings/api-key-actions";
import { makeOwnExample, removeOwnExample } from "@/app/(app)/library/[bookId]/example-actions";
import { finishRecall, suggestRecallMarks } from "@/app/(app)/library/[bookId]/recall/actions";
import { getAnswerFeedback, getCardFeedbackState, markCardFeedbackSeen } from "@/app/(app)/personal/answer-feedback-actions";
import { promoteLesson, recordVerdict } from "@/app/(app)/personal/promotion-actions";
import { cancelBookUpload, finalizeBookUpload, prepareBookUpload, retryBookIngestion } from "@/app/(app)/personal/self-mastery-actions";
import { readLink } from "@/app/(app)/library/source-actions";

export const dynamic = "force-dynamic";
// AI actions (an example, feedback, recall suggestions) can take longer than the host's default; 60 s is this plan's limit.
export const maxDuration = 60;

/**
 * The phone app's one door to the server (POST { action, args }). The phone signs in with Supabase itself and sends its access
 * token; this route runs one of the web's OWN actions as that person (runAsPhone: createClient uses the token, so requireUser,
 * the row rules and every check inside the action are the web's). Only the actions listed here can be run, each with its own
 * argument shape. No cookie is read, so a browser cannot be tricked into calling it (it never sends a bearer token by itself).
 * An action's answer goes back as JSON; an error is never echoed (only a plain message).
 */
const MAX_BODY_BYTES = 64 * 1024;

const str = (v: unknown): string => (typeof v === "string" ? v : "");

/** Each action: how the phone's JSON arguments become the web action's arguments. A null-prototype map, so "constructor" etc. are not actions. */
const ACTIONS: Record<string, (args: unknown[]) => Promise<unknown>> = Object.assign(Object.create(null), {
  getApiKeyStatuses: () => getApiKeyStatuses(),
  // The web takes the key inside a FormData (so it is never printed in a dev log); the phone's JSON is turned into one here.
  saveApiKey: ([o]: unknown[]) => {
    const input = (o && typeof o === "object" ? o : {}) as Record<string, unknown>;
    const form = new FormData();
    for (const k of ["provider", "key", "label", "modelTier"]) form.set(k, str(input[k]));
    return saveApiKey(form);
  },
  removeApiKey: ([provider]: unknown[]) => removeApiKey(str(provider)),
  testStoredKey: ([provider, tier]: unknown[]) => testStoredKey(str(provider), (str(tier) || "cheap") as Parameters<typeof testStoredKey>[1]),
  makeOwnExample: ([lessonId]: unknown[]) => makeOwnExample(str(lessonId)),
  removeOwnExample: ([lessonId]: unknown[]) => removeOwnExample(str(lessonId)),
  suggestRecallMarks: ([bookId, recallId]: unknown[]) => suggestRecallMarks(str(bookId), str(recallId)),
  finishRecall: ([bookId, recallId, written]: unknown[]) => finishRecall(str(bookId), str(recallId), str(written)),
  getAnswerFeedback: ([cardId, answer]: unknown[]) => getAnswerFeedback(str(cardId), str(answer)),
  getCardFeedbackState: ([cardId]: unknown[]) => getCardFeedbackState(str(cardId)),
  markCardFeedbackSeen: ([ids]: unknown[]) => markCardFeedbackSeen(Array.isArray(ids) ? ids.filter((x): x is string => typeof x === "string") : []),
  // these two read and check their own object (unknown in, validated inside)
  recordVerdict: ([input]: unknown[]) => recordVerdict(input),
  promoteLesson: ([input]: unknown[]) => promoteLesson(input),
  // Adding a book: the same three steps as the web's "Add a book" (prepare -> the phone uploads to the signed address -> finalize).
  // Every value is checked again inside the action (size, type, title, the path is rebuilt from the person and the book).
  prepareBookUpload: ([title, author, mode, size, filename, attemptId, origin]: unknown[]) =>
    prepareBookUpload(
      str(title),
      str(author),
      mode === "batch" ? "batch" : "standard",
      typeof size === "number" && Number.isFinite(size) ? size : 0,
      str(filename),
      typeof attemptId === "string" ? attemptId : undefined,
      origin && typeof origin === "object" ? (origin as Parameters<typeof prepareBookUpload>[6]) : undefined,
    ),
  finalizeBookUpload: ([bookId, path]: unknown[]) => finalizeBookUpload(str(bookId), str(path)),
  cancelBookUpload: ([bookId]: unknown[]) => cancelBookUpload(str(bookId)),
  retryBookIngestion: ([bookId]: unknown[]) => retryBookIngestion(str(bookId)),
  readLink: ([link]: unknown[]) => readLink(str(link)),
});

/** The token's claims. Only read AFTER getAuthedUser has verified the token (signature, expiry); a part that can't be read is no claims. */
function claimsOf(token: string): Record<string, unknown> {
  try {
    const part = token.split(".")[1] ?? "";
    const json = JSON.parse(Buffer.from(part, "base64url").toString("utf8")) as unknown;
    return json && typeof json === "object" ? (json as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

const refuse = (message: string, status: number) => NextResponse.json({ ok: false, error: message }, { status });

export async function POST(request: NextRequest) {
  const token = bearerToken(request.headers.get("authorization"));
  if (!token) return refuse("Not signed in.", 401);

  return runAsPhone(token, async () => {
    // An outage is "can't be reached"; any other failure to read the token (junk that only looks like one) is "not signed in".
    const user = await getAuthedUser().catch((e: unknown) => (e instanceof ServiceUnavailableError ? undefined : null));
    if (user === undefined) return refuse("ULM can't be reached right now. Wait a moment and try again.", 503);
    if (!user) return refuse("Not signed in.", 401);
    // The AI connector's short session (made on the server, never handed out) is never a phone: a second wall in case one ever leaves.
    if (claimsOf(token)[CONNECTOR_CLAIM]) return refuse("Not signed in.", 401);

    // The phone always says how big its request is; without that the body would be read whole before it could be measured.
    if (request.headers.get("content-length") === null) return refuse("That request needs its length.", 411);

    const declared = Number(request.headers.get("content-length") ?? "0");
    if (declared > MAX_BODY_BYTES) return refuse("That request is too large.", 413);
    const text = await request.text();
    if (text.length > MAX_BODY_BYTES) return refuse("That request is too large.", 413);
    let body: unknown;
    try {
      body = JSON.parse(text);
    } catch {
      return refuse("That request couldn't be read.", 400);
    }
    const { action, args } = (body && typeof body === "object" ? body : {}) as { action?: unknown; args?: unknown };
    const run = typeof action === "string" ? ACTIONS[action] : undefined;
    if (!run) return refuse("Unknown action.", 404);

    try {
      const result = await run(Array.isArray(args) ? args : []);
      return NextResponse.json({ ok: true, result });
    } catch {
      return refuse("Something went wrong. Try again.", 500);
    }
  });
}
