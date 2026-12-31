// A signed-out visitor: every private page and every server action refuses, and touches nothing.
//
// The app's own pages, actions and readers run for real. Only the cookie-bound client factory is replaced by a fake
// client for a visitor with no session: it reports "no session" and RECORDS every database or storage call (and throws
// on it), so a function that reads or writes anything before checking who is asking fails here. No Docker needed.
// (Written from Engineer 2's independent check of card 8a, which first found four guard gaps; this keeps them closed.)
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

const calls: string[] = [];

function signedOutClient() {
  const touch = (what: string) => () => {
    calls.push(what);
    throw new Error(`signed-out visitor touched the database: ${what}`);
  };
  return {
    auth: {
      // what the real session read returns when there is no verified token
      getClaims: async () => ({ data: null, error: { message: "no session" } }),
      getUser: async () => ({ data: { user: null }, error: { message: "no session" } }),
      getSession: async () => ({ data: { session: null }, error: null }),
    },
    from: (table: string) => touch(`from:${table}`)(),
    rpc: (fn: string) => touch(`rpc:${fn}`)(),
    storage: { from: (bucket: string) => touch(`storage:${bucket}`)() },
  };
}

vi.mock("@/lib/supabase/server", () => ({ createClient: async () => signedOutClient() }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn(), revalidateTag: vi.fn() }));
vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    throw new Error(`NEXT_REDIRECT ${to}`);
  },
  notFound: () => {
    throw new Error("NEXT_NOT_FOUND");
  },
}));
vi.mock("next/headers", () => ({ cookies: async () => ({ getAll: () => [], set: () => {} }), headers: async () => new Headers() }));

beforeEach(() => {
  calls.length = 0;
});

const ID = "a1000000-0000-0000-0000-000000000001";
const OTHER_ID = "aaaaaaaa-0000-0000-0000-00000000000a";

/** Sign-in, sign-up, password-reset request and sign-out are meant to work for a visitor without a session. */
const OPEN_ACTIONS = new Set(["signIn", "signUp", "requestPasswordReset", "signOut"]);

/** Plausible arguments for each action; the function must refuse before looking at them. */
function argsFor(name: string): unknown[] {
  switch (name) {
    case "renameBook":
      return [ID, { title: "x" }];
    case "deleteBook":
    case "cancelBookUpload":
    case "retryBookIngestion":
    case "cancelAgentBookWork":
    case "fetchSourceChunkText":
    case "revealCardAnswer":
    case "revealLessonContext":
    case "fetchCurrentCardState":
    case "finishSession":
    case "prepareReaderDoc":
    case "cancelReaderImport":
    case "getReaderBootstrap":
    case "deleteHighlight":
    case "listHighlights":
    case "rankBookIdeas":
    case "findBookFoundations":
      return [ID];
    case "compareIdea":
      return [[ID, OTHER_ID]];
    case "confirmReaderImport":
      return [ID, { title: "x" }];
    case "createReaderImport":
      return [{ kind: "paste" }];
    case "saveReaderPosition":
    case "createHighlight":
    case "recordReaderSession":
    case "updateReaderSettings":
      return [{ bookId: ID }];
    case "prepareBookUpload":
      return ["t", "", "standard", 100, "a.pdf"];
    case "finalizeBookUpload":
      return [ID, `${OTHER_ID}/${ID}.pdf`];
    case "gradeCard":
      return [{ cardId: ID, sessionId: ID, rating: 3, elapsedMs: 1, answeredText: "", confidence: null }];
    case "logSelfExplanation":
      return [{ lessonId: ID, sessionId: ID, prompt: "p", response: "r" }];
    case "getTeachableLessons":
    case "getLessonFeedbackState":
    case "getCardFeedbackState":
      return [ID];
    case "submitTeachBack":
      return [ID, "my own words"];
    case "getAnswerFeedback":
      return [ID, "my answer"];
    case "markLessonFeedbackSeen":
    case "markCardFeedbackSeen":
      return [[ID]];
    case "writeScenarioQuestions":
      return [ID];
    case "makePodcastPart":
      return [ID, "book", [ID]];
    case "removePodcastPart":
      return [ID];
    case "searchMyLibrary":
      return ["a question"];
    case "promoteLesson":
      return [{ lessonId: ID, cue: "lunch ends", action: "walk" }];
    case "recordVerdict":
      return [{ promotionId: ID, verdict: "adopted", reason: "", answered: 0 }];
    case "removeApiKey":
    case "testStoredKey":
      return ["openai"];
    case "saveApiKey": {
      const form = new FormData();
      form.set("provider", "openai");
      form.set("apiKey", "not-a-real-key");
      return [form];
    }
    case "saveReviewSettings":
      return [{}];
    case "deleteMyAccount": {
      const form = new FormData();
      form.set("password", "pw-12345678");
      form.set("confirmation", "DELETE MY ACCOUNT");
      return [{}, form];
    }
    case "updatePassword": {
      const form = new FormData();
      form.set("password", "longenoughpassword");
      form.set("confirmPassword", "longenoughpassword");
      return [{}, form];
    }
    default:
      return [];
  }
}

/** Every file under app/ whose first statement is the "use server" directive. */
function findServerActionFiles(dir = path.join(process.cwd(), "app")): string[] {
  const found: string[] = [];
  for (const entry of readdirSync(dir)) {
    const full = path.join(dir, entry);
    if (statSync(full).isDirectory()) {
      if (entry !== "__tests__" && entry !== "node_modules") found.push(...findServerActionFiles(full));
    } else if (/\.(ts|tsx)$/.test(entry)) {
      const text = readFileSync(full, "utf8").replace(/^(\s*(\/\/[^\n]*\n|\/\*[\s\S]*?\*\/))*\s*/, "");
      if (/^["']use server["']/.test(text)) found.push(path.relative(process.cwd(), full).split(path.sep).join("/"));
    }
  }
  return found.sort();
}

describe("signed out: every private page and server action refuses and touches nothing", () => {
  it("every exported server action throws or redirects, and makes no database call", async () => {
    const mods: Record<string, () => Promise<Record<string, unknown>>> = {
      "app/(app)/actions.ts": () => import("@/app/(app)/actions"),
      "app/(app)/library/book-actions.ts": () => import("@/app/(app)/library/book-actions"),
      "app/(app)/personal/reader-actions.ts": () => import("@/app/(app)/personal/reader-actions"),
      "app/(app)/personal/self-mastery-actions.ts": () => import("@/app/(app)/personal/self-mastery-actions"),
      "app/(app)/personal/self-mastery-session-actions.ts": () => import("@/app/(app)/personal/self-mastery-session-actions"),
      "app/(app)/personal/teach-back-actions.ts": () => import("@/app/(app)/personal/teach-back-actions"),
      "app/(app)/personal/answer-feedback-actions.ts": () => import("@/app/(app)/personal/answer-feedback-actions"),
      "app/(app)/personal/promotion-actions.ts": () => import("@/app/(app)/personal/promotion-actions"),
      "app/(app)/library/search-actions.ts": () => import("@/app/(app)/library/search-actions"),
      "app/(app)/library/scenario-actions.ts": () => import("@/app/(app)/library/scenario-actions"),
      "app/(app)/library/[bookId]/practice-actions.ts": () => import("@/app/(app)/library/[bookId]/practice-actions"),
      "app/(app)/library/source-actions.ts": () => import("@/app/(app)/library/source-actions"),
      "app/(app)/settings/api-key-actions.ts": () => import("@/app/(app)/settings/api-key-actions"),
      "app/(app)/settings/review-settings-actions.ts": () => import("@/app/(app)/settings/review-settings-actions"),
      "app/(app)/settings/ai-settings-actions.ts": () => import("@/app/(app)/settings/ai-settings-actions"),
      "app/(app)/library/hide-lesson-actions.ts": () => import("@/app/(app)/library/hide-lesson-actions"),
      "app/(app)/library/delete-lesson-actions.ts": () => import("@/app/(app)/library/delete-lesson-actions"),
      "app/(app)/library/life-lesson-actions.ts": () => import("@/app/(app)/library/life-lesson-actions"),
      "app/(app)/settings/account-actions.ts": () => import("@/app/(app)/settings/account-actions"),
      "app/(app)/settings/notification-actions.ts": () => import("@/app/(app)/settings/notification-actions"),
      "app/(app)/settings/connection-actions.ts": () => import("@/app/(app)/settings/connection-actions"),
      "app/(app)/feed/actions.ts": () => import("@/app/(app)/feed/actions"),
      "app/(app)/library/concepts/actions.ts": () => import("@/app/(app)/library/concepts/actions"),
      "app/(app)/library/concepts/two-authors/actions.ts": () => import("@/app/(app)/library/concepts/two-authors/actions"),
      "app/(app)/library/[bookId]/example-actions.ts": () => import("@/app/(app)/library/[bookId]/example-actions"),
      "app/(app)/library/[bookId]/story-actions.ts": () => import("@/app/(app)/library/[bookId]/story-actions"),
      "app/(app)/library/[bookId]/angle-actions.ts": () => import("@/app/(app)/library/[bookId]/angle-actions"),
      "app/(app)/library/[bookId]/more-ideas-actions.ts": () => import("@/app/(app)/library/[bookId]/more-ideas-actions"),
      "app/(app)/library/[bookId]/learning-notes-actions.ts": () => import("@/app/(app)/library/[bookId]/learning-notes-actions"),
      "app/(app)/library/[bookId]/scenario-mine-actions.ts": () => import("@/app/(app)/library/[bookId]/scenario-mine-actions"),
      "app/(app)/library/ask/actions.ts": () => import("@/app/(app)/library/ask/actions"),
      "app/(app)/library/shared/actions.ts": () => import("@/app/(app)/library/shared/actions"),
      "app/(app)/library/[bookId]/podcast/actions.ts": () => import("@/app/(app)/library/[bookId]/podcast/actions"),
      "app/(app)/library/[bookId]/test-actions.ts": () => import("@/app/(app)/library/[bookId]/test-actions"),
      "app/(app)/library/[bookId]/recall/actions.ts": () => import("@/app/(app)/library/[bookId]/recall/actions"),
      "app/(app)/library/[bookId]/ranking-actions.ts": () => import("@/app/(app)/library/[bookId]/ranking-actions"),
      "app/(app)/library/[bookId]/foundations-actions.ts": () => import("@/app/(app)/library/[bookId]/foundations-actions"),
      "app/(app)/library/concepts/compare-actions.ts": () => import("@/app/(app)/library/concepts/compare-actions"),
      "app/(app)/library/concepts/pair-actions.ts": () => import("@/app/(app)/library/concepts/pair-actions"),
      "app/(app)/settings/about-actions.ts": () => import("@/app/(app)/settings/about-actions"),
      "app/(app)/library/[bookId]/goal-actions.ts": () => import("@/app/(app)/library/[bookId]/goal-actions"),
      "app/(app)/settings/offline-actions.ts": () => import("@/app/(app)/settings/offline-actions"),
      "app/(app)/library/palaces/palace-actions.ts": () => import("@/app/(app)/library/palaces/palace-actions"),
      "app/(app)/review/training/actions.ts": () => import("@/app/(app)/review/training/actions"),
    };

    // A new "use server" file must be added to this test, so it cannot ship without being checked here.
    const covered = Object.keys(mods);
    // (app/(auth)/actions.ts is the sign-in / sign-up / password-reset file: open to a visitor by design.)
    const authFiles = findServerActionFiles().filter((f) => f !== "app/(auth)/actions.ts");
    const missing = authFiles.filter((f) => !covered.includes(f));
    expect(missing, "server action files this signed-out test does not cover (add them to `mods`)").toEqual([]);

    const seen: string[] = [];
    for (const [file, load] of Object.entries(mods)) {
      const mod = await load();
      for (const [name, fn] of Object.entries(mod)) {
        if (typeof fn !== "function" || OPEN_ACTIONS.has(name)) continue;
        seen.push(`${file}:${name}`);
        calls.length = 0;
        let outcome = "returned";
        let value: unknown;
        try {
          value = await (fn as (...a: unknown[]) => Promise<unknown>)(...argsFor(name));
        } catch (e) {
          outcome = (e as Error).message;
        }
        // getDueSummary is a read for a render path: it may return null instead of throwing, but must show nothing and read nothing
        if (name === "getDueSummary") {
          expect(value, `${name} must return null`).toBeNull();
        } else {
          expect(outcome, `${file}:${name} must refuse a signed-out caller`).toMatch(/Not authenticated|NEXT_REDIRECT \/login|no authenticated user/);
        }
        expect(calls, `${file}:${name} must not touch the database`).toEqual([]);
      }
    }
    expect(seen.length).toBeGreaterThanOrEqual(18);
    // imports every server action file cold: under a full parallel run on a slow machine that takes longer than the default 5 s
  }, 20_000);

  it("every private page and the (app) layout redirect to /login and read nothing", async () => {
    const pages: Record<string, () => Promise<unknown>> = {
      "/home": async () => (await import("@/app/(app)/home/page")).default(),
      "/library": async () => (await import("@/app/(app)/library/page")).default(),
      "/library/[bookId]": async () => (await import("@/app/(app)/library/[bookId]/page")).default({ params: Promise.resolve({ bookId: ID }) }),
      "/library/[bookId]/recall": async () =>
        (await import("@/app/(app)/library/[bookId]/recall/page")).default({ params: Promise.resolve({ bookId: ID }), searchParams: Promise.resolve({}) }),
      "/library/[bookId]/podcast": async () => (await import("@/app/(app)/library/[bookId]/podcast/page")).default({ params: Promise.resolve({ bookId: ID }) }),
      "/read/[bookId]": async () =>
        (await import("@/app/(app)/read/[bookId]/page")).default({ params: Promise.resolve({ bookId: ID }), searchParams: Promise.resolve({}) }),
      "/read/speed-test": async () => (await import("@/app/(app)/read/speed-test/page")).default(),
      "/library/shared": async () => (await import("@/app/(app)/library/shared/page")).default(),
      "/library/ask": async () => (await import("@/app/(app)/library/ask/page")).default(),
      "/library/concepts/two-authors": async () => (await import("@/app/(app)/library/concepts/two-authors/page")).default(),
      "/library/palaces": async () => (await import("@/app/(app)/library/palaces/page")).default(),
      "/library/palaces/new": async () => (await import("@/app/(app)/library/palaces/new/page")).default({ searchParams: Promise.resolve({}) }),
      "/library/palaces/routes/new": async () => (await import("@/app/(app)/library/palaces/routes/new/page")).default(),
      "/library/palaces/routes/record": async () => (await import("@/app/(app)/library/palaces/routes/record/page")).default(),
      "/library/palaces/routes/[routeId]": async () => (await import("@/app/(app)/library/palaces/routes/[routeId]/page")).default({ params: Promise.resolve({ routeId: ID }) }),
      "/library/palaces/house/tour": async () => (await import("@/app/(app)/library/palaces/house/tour/page")).default(),
      "/library/palaces/[palaceId]": async () =>
        (await import("@/app/(app)/library/palaces/[palaceId]/page")).default({ params: Promise.resolve({ palaceId: ID }), searchParams: Promise.resolve({}) }),
      "/library/palaces/[palaceId]/walk": async () =>
        (await import("@/app/(app)/library/palaces/[palaceId]/walk/page")).default({ params: Promise.resolve({ palaceId: ID }), searchParams: Promise.resolve({ mode: "recall" }) }),
      "/review": async () => (await import("@/app/(app)/review/page")).default(),
      "/review/training": async () => (await import("@/app/(app)/review/training/page")).default(),
      "/review/weak-spots": async () => (await import("@/app/(app)/review/weak-spots/page")).default(),
      "/settings": async () => (await import("@/app/(app)/settings/page")).default(),
      "/reset-password": async () => (await import("@/app/(app)/reset-password/page")).default(),
      "(app) layout": async () => (await import("@/app/(app)/layout")).default({ children: null }),
    };
    for (const [url, run] of Object.entries(pages)) {
      calls.length = 0;
      await expect(run(), `${url} must redirect a signed-out visitor`).rejects.toThrow("NEXT_REDIRECT /login");
      expect(calls, `${url} must not touch the database`).toEqual([]);
    }
    // imports every private page once: a cold run on a slow machine takes longer than the default 5 s
  }, 20_000);

  it("the data readers behind the pages also refuse", async () => {
    const lib = await import("@/lib/self-mastery/get-library");
    const detail = await import("@/lib/self-mastery/get-book-detail");
    await expect(lib.getSelfMasteryLibrary()).rejects.toThrow("Not authenticated");
    await expect(detail.getBookDetail(ID)).rejects.toThrow("Not authenticated");
    expect(calls).toEqual([]);
  });
});
