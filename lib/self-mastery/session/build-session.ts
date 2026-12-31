// Supabase orchestration for the retrieval session. Every read/write targets `study_sessions`
// (this app's own table), and day bounds come from `resolveLocalTime` / `addDaysToDateString`
// (lib/date-utils.ts) rather than the runtime's local Date getters: a server has no reason to run
// in the user's timezone, so calendar dates are always strings, never raw instants.
import { createClient } from "@/lib/supabase/server";
import { addDaysToDateString, resolveLocalTime } from "@/lib/date-utils";
import { getScheduler, toFsrsCard, toRpcNextState, computeNextState, type DbCardState } from "@/lib/self-mastery/fsrs-scheduler";
import { getUserFsrsWeights } from "@/lib/self-mastery/fsrs-tuning";
import { cardRetrievability, averageRetrievability, type CardStateForStrength } from "@/lib/self-mastery/memory-strength";
import { computeMedianElapsedMs, estimateSessionCapacity, allocateQueueLimits, remainingNewAllowance, MAX_SESSION_MINUTES, NEW_KEPT } from "./queue-limits";
import { groupQueueIntoPlan } from "./plan";
import { fetchHeldCardIds, PAGE_ROWS } from "./level-up";
import type { StudyMethodId } from "@/lib/self-mastery/study-methods";
import type {
  BuiltSession,
  EffortfulWinMoment,
  FreezeConsumed,
  PromptType,
  QueueEntry,
  QueueReason,
  RawSession,
  SessionCard,
  SessionCompletionResult,
  SessionSettings,
} from "./types";
import { storable } from "@/lib/self-mastery/storable-text";

type TypedClient = Awaited<ReturnType<typeof createClient>>;

/** `card_states` row shape for `computeSessionBookStrengths` — same fields `get-book-detail.ts`'s own `CardStateRow` selects, kept local rather than shared since the two callers select through differently-typed clients. */
interface SessionCardStateRow {
  card_id: string;
  state: "new" | "learning" | "review" | "relearning";
  stability: number | null;
  difficulty: number | null;
  due_at: string | null;
  reps: number;
  lapses: number;
  last_review_at: string | null;
  learning_steps: number;
}

export async function loadSessionSettings(client: TypedClient, userId: string): Promise<SessionSettings> {
  const { data, error } = await client
    .from("user_settings")
    .select("session_target_minutes, daily_new_limit, ai_grading_enabled, desired_retention")
    .eq("user_id", userId)
    .single();
  if (error) throw error;
  return {
    sessionTargetMinutes: data.session_target_minutes,
    dailyNewLimit: data.daily_new_limit,
    aiGradingEnabled: data.ai_grading_enabled,
    desiredRetention: Number(data.desired_retention),
  };
}

export async function loadRecentElapsedMs(client: TypedClient, userId: string, limit = 50): Promise<number[]> {
  const { data, error } = await client
    .from("reviews")
    .select("elapsed_ms")
    .eq("user_id", userId)
    .order("reviewed_at", { ascending: false })
    .limit(limit);
  if (error) throw error;
  return (data ?? []).map((r) => r.elapsed_ms).filter((ms): ms is number => ms !== null);
}

/** PostgREST's list of ids for `not in`. The ids come from the database, never from the browser. */
const idList = (ids: readonly string[]) => `(${ids.join(",")})`;

/** `without`: books whose cards are not counted (the training track, which has its own session). */
export async function countDueCards(client: TypedClient, userId: string, now: Date, without: readonly string[] = []): Promise<number> {
  // Only cards that get_session_queue can serve: a book that is not hidden (deleted_at is null) and a card that is not
  // paused (suspended_at is null). Counting the rest would show "3 due" and open an empty session.
  let query = client
    .from("card_states")
    .select("card_id, books!inner(deleted_at), cards!inner(suspended_at, lessons!inner(hidden_at))", { count: "exact", head: true })
    .eq("user_id", userId)
    .neq("state", "new")
    .lte("due_at", now.toISOString())
    .is("books.deleted_at", null)
    .is("cards.suspended_at", null)
    .is("cards.lessons.hidden_at", null); // nor the cards of a lesson the person hid ("Not useful"), as get_session_queue
  if (without.length > 0) query = query.not("book_id", "in", idList(without));
  const { count, error } = await query;
  if (error) throw error;
  return count ?? 0;
}

/**
 * Cards never reviewed at all (`state = 'new'`) — deliberately separate
 * from countDueCards, which excludes them (get_session_queue's own "due"
 * CTE excludes state='new' the same way, matching that RPC's own reason,
 * new material has no scheduled due date to be lte(now) against). A
 * brand-new account with a freshly seeded/ingested deck has zero due cards
 * by this definition, not because there's nothing to study but because
 * nothing has been touched yet — the distinction the Home affordance's
 * copy needs so day one doesn't read as "No cards due today" (which sounds
 * like caught-up-and-done) when the honest state is "ready to start."
 */
export async function countNewCards(client: TypedClient, userId: string, without: readonly string[] = []): Promise<number> {
  // Same rule as countDueCards: cards of a hidden book and paused cards are not counted.
  let query = client
    .from("card_states")
    .select("card_id, books!inner(deleted_at), cards!inner(suspended_at, lessons!inner(hidden_at))", { count: "exact", head: true })
    .eq("user_id", userId)
    .eq("state", "new")
    .is("books.deleted_at", null)
    .is("cards.suspended_at", null)
    .is("cards.lessons.hidden_at", null); // nor the cards of a lesson the person hid ("Not useful"), as get_session_queue
  if (without.length > 0) query = query.not("book_id", "in", idList(without));
  const { count, error } = await query;
  if (error) throw error;
  return count ?? 0;
}

/** The new cards a session may start now: the new cards above less the why and scenario questions that must still wait (level-up.ts). */
export async function countIntroducibleNewCards(client: TypedClient, userId: string, without: readonly string[] = []): Promise<number> {
  const all = await countNewCards(client, userId, without);
  if (all === 0) return 0;
  return Math.max(0, all - (await fetchHeldCardIds(client, userId, without)).size);
}

/**
 * New cards the person has already started on their local `localDate`: reviews whose `state_before` was 'new', in that
 * day's window in `timezone`. This, not `study_sessions.new_cards_introduced` (077 added the column but no migration
 * ever writes it: NULL on all 36 learn sessions), is the record of an introduction, and it covers every path that
 * grades a card (session, MCP) -- so a resumed or second same-day session can't hand out the daily limit again.
 */
export async function countNewCardsIntroduced(client: TypedClient, userId: string, localDate: string, timezone: string, without: readonly string[] = []): Promise<number> {
  const startUTC = resolveLocalTime(localDate, "00:00", timezone).toISOString();
  const endUTC = resolveLocalTime(addDaysToDateString(localDate, 1), "00:00", timezone).toISOString();
  let query = client
    .from("reviews")
    .select("id", { count: "exact", head: true })
    .eq("user_id", userId)
    .eq("state_before", "new")
    .gte("reviewed_at", startUTC)
    .lt("reviewed_at", endUTC);
  if (without.length > 0) query = query.not("book_id", "in", idList(without));
  const { count, error } = await query;
  if (error) throw error;
  return count ?? 0;
}

/**
 * "N cards due tomorrow" — the session-complete preview. Computed
 * client-side from stored FSRS state, no RPC needed. `todayStr`/`timezone`
 * should reflect "now" at session-complete time, not session-start time — a
 * session can span into a new local day, and "tomorrow" should always mean
 * the day after whichever day it actually is when this is shown.
 */
export async function countDueTomorrow(
  client: TypedClient,
  userId: string,
  todayStr: string,
  timezone: string
): Promise<number> {
  const tomorrowStr = addDaysToDateString(todayStr, 1);
  const dayAfterStr = addDaysToDateString(todayStr, 2);
  const startUTC = resolveLocalTime(tomorrowStr, "00:00", timezone).toISOString();
  const endUTC = resolveLocalTime(dayAfterStr, "00:00", timezone).toISOString();
  const { count, error } = await client
    .from("card_states")
    .select("card_id", { count: "exact", head: true })
    .eq("user_id", userId)
    .neq("state", "new")
    .gte("due_at", startUTC)
    .lt("due_at", endUTC);
  if (error) throw error;
  return count ?? 0;
}

/** Calls `start_session`, which itself resumes an incomplete same-local-date session rather than creating a duplicate — safe to call every time the session screen mounts. */
export async function startTodaysSession(client: TypedClient, localDate: string): Promise<RawSession> {
  const { data, error } = await client.rpc("start_session", { p_local_date: localDate });
  if (error) throw error;
  return {
    id: data.id,
    userId: data.user_id,
    localDate: data.local_date ?? localDate,
    startedAt: data.started_at,
    endedAt: data.ended_at,
    cardsReviewed: data.cards_reviewed ?? 0,
    newCardsIntroduced: data.new_cards_introduced ?? 0,
  };
}

export async function fetchQueueEntries(
  client: TypedClient,
  limits: { limitDue: number; limitNew: number }
): Promise<QueueEntry[]> {
  const { data, error } = await client.rpc("get_session_queue", {
    p_limit_due: limits.limitDue,
    p_limit_new: limits.limitNew,
  });
  if (error) throw error;
  return (data ?? []).map((row) => ({
    cardId: row.card_id,
    bookId: row.book_id,
    queuePosition: row.queue_position,
    reason: row.reason as QueueReason,
  }));
}

/**
 * The queue of a session, without the why and scenario questions that must still wait (level-up.ts). The queue is asked for that many more new
 * cards, so waiting ones never crowd out the ones that may start (up to the most one database answer holds).
 */
export async function fetchSessionQueue(client: TypedClient, userId: string, limits: { limitDue: number; limitNew: number }): Promise<QueueEntry[]> {
  const held = limits.limitNew > 0 ? await fetchHeldCardIds(client, userId) : new Set<string>();
  const entries = await fetchQueueEntries(client, { limitDue: limits.limitDue, limitNew: limits.limitNew > 0 ? Math.min(limits.limitNew + held.size, PAGE_ROWS) : 0 });
  let fresh = 0;
  return entries.filter((e) => e.reason !== "new" || (!held.has(e.cardId) && ++fresh <= limits.limitNew));
}

/**
 * Hydrates CARD-backed queue entries into displayable cards. Selects
 * `id, lesson_id, prompt_type, prompt` — NEVER `answer`. See
 * lib/self-mastery/session/types.ts's SessionCard doc for why this is a
 * security invariant, not a style choice.
 *
 * Every queue entry is card-backed; an entry without a `cardId` throws
 * immediately rather than being silently mis-hydrated.
 *
 * SHORTFALL THROWS, NEVER SHRINKS (Opus architect's red-team of #24,
 * 2026-09): the previous version did `if (!row) continue`, silently
 * dropping any entry `get_session_queue` returned but `cards` no longer
 * has a row for. That is exactly the "verdict derived from silence" shape
 * this codebase's own review culture flags elsewhere (069's header,
 * lessons.embedding) — a session that should have had 8 cards quietly
 * becomes one with 6, with nothing in the UI or the logs to say why. A
 * genuine race (a card hard-deleted in the instant between
 * `get_session_queue`'s snapshot and this fetch) is real but vanishingly
 * rare and worth surfacing as a loud failure — the caller can retry
 * `buildTodaysSession` from scratch, which re-queries a queue that no
 * longer includes the vanished card, rather than the user silently getting
 * a shorter session with no explanation.
 */
export async function hydrateQueueCards(client: TypedClient, entries: QueueEntry[]): Promise<SessionCard[]> {
  if (entries.length === 0) return [];
  const ids: string[] = [];
  for (const entry of entries) {
    ids.push(entry.cardId);
  }
  const { data, error } = await client.from("cards").select("id, lesson_id, prompt_type, prompt").in("id", ids);
  if (error) throw error;

  const byId = new Map((data ?? []).map((row) => [row.id, row]));
  const hydrated: SessionCard[] = [];
  const missing: string[] = [];
  for (const entry of entries) {
    const row = byId.get(entry.cardId);
    if (!row) {
      missing.push(entry.cardId);
      continue;
    }
    hydrated.push({
      id: row.id,
      lessonId: row.lesson_id,
      bookId: entry.bookId,
      promptType: row.prompt_type as PromptType,
      prompt: row.prompt,
      reason: entry.reason,
      queuePosition: entry.queuePosition,
    });
  }
  if (missing.length > 0) {
    throw new Error(
      `hydrateQueueCards: get_session_queue returned ${entries.length} card entries but ${missing.length} have no matching cards row (ids: ${missing.join(", ")}) -- refusing to silently shrink the session`
    );
  }
  return hydrated;
}

/** Reads a single card's `answer`. Call this only after the user has committed an attempt — never to pre-fetch, never in a batch. THE non-negotiable invariant lives here: this is the one function in the whole session module allowed to select `answer`. */
export async function fetchCardAnswer(client: TypedClient, cardId: string): Promise<string> {
  const { data, error } = await client.from("cards").select("answer").eq("id", cardId).single();
  if (error) throw error;
  return data.answer;
}

export interface LessonContext {
  mechanism: string | null;
  actionTemplate: string | null;
  /** The lesson's title: the "in your own words" step after the card names it. Optional so older callers and fakes still fit. */
  title?: string | null;
}

/**
 * `lessons.mechanism`/`action_template` for the card just revealed — "why it
 * works" / "try this," the same two fields book-detail-view.tsx already
 * shows, now surfaced on the card that taught them. Read-only: no promotion
 * flow, no commitment creation (that's Phase 4).
 *
 * Same reveal-only discipline as fetchCardAnswer, for the same reason: a
 * "why"/"application" prompt is often testing exactly this content, so
 * showing it before the user commits an attempt would hand them the answer.
 * Unlike fetchCardAnswer this isn't the ONE function allowed to select
 * `answer` — it reads a different table entirely — but the call site
 * discipline (only from handleReveal, after commit) is identical.
 */
export async function fetchLessonContext(client: TypedClient, lessonId: string): Promise<LessonContext> {
  const { data, error } = await client.from("lessons").select("title, mechanism, action_template").eq("id", lessonId).single();
  if (error) throw error;
  return { mechanism: data.mechanism, actionTemplate: data.action_template, title: data.title ?? null };
}

export interface DueCardDetail {
  /** The earliest (furthest-in-the-past) due card's own due_at -- R19: "a real deadline, so it competes in the same lexicographic frame as dated items rather than always losing." Null when there are no due cards. */
  earliestDueAt: string | null;
  /** Lowest retrievability among due cards (R19). Null when there are no due cards to compute it from -- a fresh, never-touched deck with real NEW cards is still a real candidate; this function only ever describes the DUE subset, never the whole library. */
  lowestRetrievability: number | null;
}

/**
 * Real evidence for the arbiter's Self-Mastery candidate (R19). Same
 * `neq('state','new')` + `lte('due_at', now)` + servable-cards shape (book not hidden, card not paused) as countDueCards --
 * this fetches the actual rows that count is over, since dueAt/decay need
 * real per-card fields, not just a count. Self-mastery decks are small
 * (dozens of cards, single-user), so fetching real rows here is the same
 * scale assumption the rest of this module already makes.
 */
export async function fetchDueCardDetail(client: TypedClient, userId: string, now: Date): Promise<DueCardDetail> {
  const { data, error } = await client
    .from("card_states")
    .select("stability, difficulty, due_at, reps, lapses, state, last_review_at, learning_steps, books!inner(deleted_at), cards!inner(suspended_at, lessons!inner(hidden_at))")
    .eq("user_id", userId)
    .neq("state", "new")
    .lte("due_at", now.toISOString())
    .is("books.deleted_at", null)
    .is("cards.suspended_at", null)
    .is("cards.lessons.hidden_at", null); // nor the cards of a lesson the person hid ("Not useful"), as get_session_queue
  if (error) throw error;
  const rows = data ?? [];
  if (rows.length === 0) return { earliestDueAt: null, lowestRetrievability: null };

  let earliestDueAt: string | null = null;
  let earliestTime = Infinity;
  let lowestRetrievability = Infinity;
  for (const row of rows) {
    if (row.due_at) {
      const time = new Date(row.due_at).getTime();
      if (time < earliestTime) {
        earliestTime = time;
        earliestDueAt = row.due_at;
      }
    }
    const retrievability = cardRetrievability(
      {
        learningSteps: row.learning_steps,
        stability: row.stability,
        difficulty: row.difficulty,
        dueAt: row.due_at,
        reps: row.reps,
        lapses: row.lapses,
        state: row.state,
        lastReviewAt: row.last_review_at,
      },
      now
    );
    if (retrievability < lowestRetrievability) lowestRetrievability = retrievability;
  }
  return { earliestDueAt, lowestRetrievability };
}

/** Reads a card's current FSRS scheduling state — the input submitCardReview needs to compute the next state. Contains no prompt/answer text, only scheduling numbers. `null` means the card has never been reviewed. */
export async function fetchCardState(client: TypedClient, userId: string, cardId: string): Promise<DbCardState | null> {
  const { data, error } = await client
    .from("card_states")
    .select("stability, difficulty, due_at, reps, lapses, state, last_review_at, learning_steps")
    .eq("card_id", cardId)
    .eq("user_id", userId)
    .maybeSingle();
  if (error) throw error;
  if (!data) return null;
  return {
    stability: data.stability,
    difficulty: data.difficulty,
    dueAt: data.due_at,
    reps: data.reps,
    lapses: data.lapses,
    state: data.state,
    lastReviewAt: data.last_review_at,
    learningSteps: data.learning_steps,
  };
}

/** The one entry point session UIs call to load today's session — orchestrates settings, the length governor, start_session, get_session_queue, and card hydration. */
/**
 * Adds `methods` to `study_sessions.study_methods` for `sessionId`, union
 * semantics (never drops what a previous call already recorded). Read-
 * modify-write, not atomic — acceptable here (P3-03 scope decision): the
 * only two callers are buildTodaysSession (once, at session creation) and
 * submitSelfExplanation (once per interstitial, seconds apart at most), so
 * a genuine concurrent double-write is vanishingly rare, and the worst case
 * of one is a redundant id in the array, not a lost one — `studyMethodLabel`
 * callers already read through a de-duplicated view since a chip row maps
 * ids to labels, not the raw array length.
 */
export async function recordStudyMethods(client: TypedClient, sessionId: string, methods: readonly StudyMethodId[]): Promise<void> {
  if (methods.length === 0) return;
  const { data, error } = await client.from("study_sessions").select("study_methods").eq("id", sessionId).single();
  if (error) throw error;
  const current = new Set<string>(data.study_methods ?? []);
  let changed = false;
  for (const m of methods) {
    if (!current.has(m)) {
      current.add(m);
      changed = true;
    }
  }
  if (!changed) return;
  const { error: updateError } = await client
    .from("study_sessions")
    .update({ study_methods: [...current] })
    .eq("id", sessionId);
  if (updateError) throw updateError;
}

/** Read-only counterpart to `recordStudyMethods`, for the completion summary (self-mastery-session-actions.ts's `finishSession`). */
export async function fetchSessionStudyMethods(client: TypedClient, sessionId: string): Promise<StudyMethodId[]> {
  const { data, error } = await client.from("study_sessions").select("study_methods").eq("id", sessionId).single();
  if (error) throw error;
  return (data.study_methods ?? []) as StudyMethodId[];
}

export async function buildTodaysSession(
  client: TypedClient,
  input: { userId: string; localDate: string; timezone: string; now: Date; /** Books with a session of their own (the training track). */ without?: readonly string[] }
): Promise<BuiltSession> {
  // start_session MUST complete before the settings read, and this ordering is
  // load-bearing rather than stylistic.
  //
  // THE BUG THIS FIXES (found by a first-run walkthrough of a brand-new account):
  // `start_session` is the ensure-point for `user_settings` (080's
  // ensure-insert). `loadSessionSettings` reads that row with `.single()`,
  // which throws PGRST116 ("The result contains 0 rows") when it is absent.
  // Running both inside one Promise.all raced the read against the insert that
  // creates the row — and a BRAND-NEW USER LOSES THAT RACE EVERY TIME, because
  // the read has nothing to wait for. Their very first session died on
  // "Couldn't load today's session. Check your connection and try again.",
  // which is a message about the network for a defect that is pure ordering.
  //
  // Invisible to every test we had: fixtures and the SEED account already have
  // a user_settings row, so the race is unobservable unless the account has
  // genuinely never existed before. Only a real first-run journey could see it.
  //
  // The remaining four still run concurrently — none of them depends on
  // anything start_session creates.
  const session = await startTodaysSession(client, input.localDate);
  const [settings, fsrsWeights, recentElapsedMs, totalDueCount, newIntroducedToday] = await Promise.all([
    loadSessionSettings(client, input.userId),
    // a failed read fails the session, as it fails a grade on the server: scheduling without the person's weights would give other dates
    getUserFsrsWeights(client, input.userId),
    loadRecentElapsedMs(client, input.userId),
    countDueCards(client, input.userId, input.now, input.without),
    countNewCardsIntroduced(client, input.userId, input.localDate, input.timezone, input.without),
  ]);

  const medianMs = computeMedianElapsedMs(recentElapsedMs);
  const baseCapacity = estimateSessionCapacity(settings.sessionTargetMinutes, medianMs);

  // The database does not limit session_target_minutes (users can edit their own settings row), so a stored target of
  // 500 must not give a 500-minute session: never more than MAX_SESSION_MINUTES worth of cards, whatever is stored.
  const capacity = Math.min(baseCapacity, estimateSessionCapacity(MAX_SESSION_MINUTES, medianMs));

  const allowance = remainingNewAllowance(settings.dailyNewLimit, newIntroducedToday);
  // how many new cards wait only matters when the due cards alone would take the places new ones are to keep: only then is it counted
  const newWaiting = allowance > 0 && totalDueCount > capacity - Math.min(NEW_KEPT, allowance) ? await countIntroducibleNewCards(client, input.userId, input.without) : 0;
  const limits = allocateQueueLimits(capacity, totalDueCount, allowance, newWaiting);

  const entries = await fetchSessionQueue(client, input.userId, limits);
  const hydrated = await hydrateQueueCards(client, entries);
  const plan = groupQueueIntoPlan(hydrated);

  const dueIncluded = entries.filter((e) => e.reason === "due" || e.reason === "warm_up").length;
  const overflowDueCount = Math.max(0, totalDueCount - dueIncluded);

  // Name what this plan actually contains, once it is known. Never fabricated for an empty session
  // (see study-methods.ts's own header): "retrieval" only when there is something to retrieve,
  // "interleave" only when the plan genuinely mixes more than one book.
  const distinctBookIds = new Set(hydrated.map((c) => c.bookId));
  const observedMethods: StudyMethodId[] = [];
  if (hydrated.length > 0) observedMethods.push("retrieval");
  if (distinctBookIds.size > 1) observedMethods.push("interleave");
  await recordStudyMethods(client, session.id, observedMethods);

  return { session, plan, settings, fsrsWeights: fsrsWeights ?? null, overflowDueCount };
}

export interface SubmitCardReviewInput {
  /** The caller's user_settings.desired_retention. Omitting it falls back to the
   * FSRS default, which is correct ONLY where there is no user context. */
  desiredRetention?: number;
  /** P3-20: looked up for the caller's own tuned FSRS weights, if any (>=1000 reviews gate). Required, not optional -- every real call site already has this in scope from its own requireUser()/ctx.userId. */
  userId: string;
  currentState: DbCardState | null;
  cardId: string;
  /** Nullable — `submit_review`'s own SQL param accepts null (081_ulm_soft_delete_and_purge.sql: `if p_session_id is not null then update study_sessions...`), for a caller with no study_sessions row to attribute the review to (e.g. an MCP-graded review, which has no app-tracked study session). The generated RPC Args type marks this required regardless — same generator limitation already noted below for p_ai_feedback/p_ai_suggested_rating/p_next_state — so null is passed with the same `as unknown as string` cast, not by making this field genuinely optional at the call site. */
  sessionId: string | null;
  rating: 1 | 2 | 3 | 4;
  elapsedMs: number;
  /** An empty string is a legitimate, honest "I don't know" attempt — never blocked. */
  answeredText: string;
  aiFeedback: string | null;
  aiSuggestedRating: 1 | 2 | 3 | 4 | null;
  /** The calibration tap, captured BEFORE reveal (085). Optional — omitting it is fully safe and lands `null`, never required. */
  confidence: "sure" | "think_so" | "guessing" | null;
  now: Date;
}

export interface SubmittedReview {
  reviewId: string;
  scheduledDays: number;
}

/** Computes the next FSRS state and submits it through submit_review, which re-validates the transition server-side before writing the review row and the card state in one transaction. Never writes card_states directly. */
export async function submitCardReview(client: TypedClient, input: SubmitCardReviewInput): Promise<SubmittedReview> {
  // The caller's OWN desired_retention, never the default.
  //
  // This previously called getScheduler() bare, so every review written through
  // this path was scheduled at 0.9 regardless of what the user had chosen. The
  // live grade path (the session overlay -> offline queue) computes nextState
  // itself with the correct value, so the defect was invisible: this function
  // is currently reachable only via gradeCard, which no UI calls today. It was
  // documented as "the simpler, correct online-only path" — and it was not
  // correct, so the first future caller would have silently lost the setting.
  //
  // Exactly the chokepoint-bypass shape the project's calendar-date rule records for the prayer-time
  // fix: when a value is fixed at one call site, grep for the ones that skip it.
  const weights = await getUserFsrsWeights(client, input.userId);
  const scheduler = getScheduler(input.desiredRetention, weights);
  const current = toFsrsCard(input.currentState, input.now);
  const { card: nextCard, scheduledDays } = computeNextState(scheduler, current, input.rating, input.now);
  const nextState = toRpcNextState(nextCard);

  const { data, error } = await client.rpc("submit_review", {
    p_card_id: input.cardId,
    p_session_id: input.sessionId as unknown as string,
    p_rating: input.rating,
    p_elapsed_ms: input.elapsedMs,
    // typed by the person, written by an AI: either may hold what the database refuses, and the review would be lost with it
    p_answered_text: storable(input.answeredText),
    p_ai_feedback: (input.aiFeedback === null ? null : storable(input.aiFeedback)) as unknown as string,
    p_ai_suggested_rating: input.aiSuggestedRating as unknown as number,
    p_next_state: nextState as unknown as never,
    p_confidence: input.confidence ?? undefined,
  });
  if (error) throw error;

  return { reviewId: data!.id, scheduledDays };
}

/**
 * Per-book retrievability (P2-17) for every book this session actually
 * reviewed — feeds `complete_session`'s `book_milestone` effortful-win
 * check (migration 200). Same computation as `get-book-detail.ts`'s own
 * Memory Strength bar: the mean `averageRetrievability` across EVERY card
 * in the book (not just this session's), never excluding an untouched
 * card from the denominator — so the 80% threshold means exactly what the
 * bar the user already sees means, computed in exactly the one place this
 * codebase does the FSRS forgetting-curve math (migration 200's own
 * header on why that split matters).
 *
 * Returns `{}` (not an error) when the session touched no book — an empty
 * session — so callers can pass the result
 * straight through without a branch.
 */
export async function computeSessionBookStrengths(
  client: TypedClient,
  userId: string,
  sessionId: string,
  now: Date
): Promise<Record<string, number>> {
  const { data: reviewRows, error: reviewsError } = await client.from("reviews").select("book_id").eq("session_id", sessionId).eq("user_id", userId);
  if (reviewsError) throw reviewsError;
  const bookIds = [...new Set((reviewRows ?? []).map((r) => r.book_id).filter((id): id is string => id != null))];
  if (bookIds.length === 0) return {};

  const { data: cardRows, error: cardsError } = await client.from("cards").select("id, book_id").eq("user_id", userId).in("book_id", bookIds);
  if (cardsError) throw cardsError;
  const cards = cardRows ?? [];
  if (cards.length === 0) return {};

  const cardIds = cards.map((c) => c.id);
  const { data: stateRows, error: statesError } = await client
    .from("card_states")
    .select("card_id, state, stability, difficulty, due_at, reps, lapses, last_review_at, learning_steps")
    .eq("user_id", userId)
    .in("card_id", cardIds);
  if (statesError) throw statesError;
  const stateByCardId = new Map(((stateRows ?? []) as SessionCardStateRow[]).map((s) => [s.card_id, s]));
  const toCardStateForStrength = (row: SessionCardStateRow | undefined): CardStateForStrength | null =>
    row
      ? {
          state: row.state,
          stability: row.stability,
          difficulty: row.difficulty,
          dueAt: row.due_at,
          reps: row.reps,
          lapses: row.lapses,
          lastReviewAt: row.last_review_at,
          learningSteps: row.learning_steps,
        }
      : null;

  const cardsByBook = new Map<string, typeof cards>();
  for (const c of cards) {
    const list = cardsByBook.get(c.book_id) ?? [];
    list.push(c);
    cardsByBook.set(c.book_id, list);
  }

  const result: Record<string, number> = {};
  for (const bookId of bookIds) {
    const bookCards = cardsByBook.get(bookId) ?? [];
    const cardStates = bookCards.map((c) => toCardStateForStrength(stateByCardId.get(c.id)));
    result[bookId] = averageRetrievability(cardStates, now);
  }
  return result;
}

/** Calls complete_session, which recomputes streak/freeze state server-side and is idempotent — safe to call twice (e.g. a flaky retry) without double-counting the streak. `bookStrengths` (P2-17) lets the RPC's `book_milestone` check run against real numbers; omit or pass `{}` for a session that touched no book. */
export async function completeTodaysSession(
  client: TypedClient,
  sessionId: string,
  bookStrengths?: Record<string, number>
): Promise<SessionCompletionResult> {
  const { data, error } = await client.rpc("complete_session", {
    p_session_id: sessionId,
    p_book_strengths: (bookStrengths ?? {}) as unknown as never,
  });
  if (error) throw error;
  const result = data as unknown as {
    current_streak: number;
    longest_streak: number;
    freezes_available: number;
    total_reviews: number;
    total_sessions: number;
    freeze_consumed?: FreezeConsumed | null;
    effortful_win?: EffortfulWinMoment | null;
  };
  return {
    currentStreak: result.current_streak,
    longestStreak: result.longest_streak,
    freezesAvailable: result.freezes_available,
    totalReviews: result.total_reviews,
    totalSessions: result.total_sessions,
    freezeConsumed: result.freeze_consumed ?? null,
    effortfulWin: result.effortful_win ?? null,
  };
}

/**
 * The server-side authoritative count of cards graded in this session.
 * Never derive this from a client-local counter — that resets to 0 on any
 * app relaunch mid-session, so a session graded 3 cards, relaunched, then
 * graded 5 more would show "5 cards reviewed" on screen while the database
 * has 8. `study_sessions.cards_reviewed` increments server-side on every
 * graded card (submit_review) and therefore survives relaunch for free.
 */
export async function fetchSessionCardsReviewed(client: TypedClient, sessionId: string): Promise<number> {
  const { data, error } = await client.from("study_sessions").select("cards_reviewed").eq("id", sessionId).single();
  if (error) throw error;
  return data.cards_reviewed ?? 0;
}

export interface SubmittedSelfExplanation {
  id: string;
  createdAt: string;
}

/**
 * Self-explanation interstitials: ungraded by design, insert-only.
 * `response: null` records a skip, which carries no penalty and is exactly
 * as valid a row as an answered one.
 *
 * `sessionId` is nullable — `self_explanations.session_id` has always
 * accepted null (073_ulm_self_explanations.sql: `references
 * study_sessions(id) on delete set null`) for a caller with no app-tracked
 * study session to attribute it to (e.g. an MCP-logged reflection).
 *
 * Returns the inserted row's real id/created_at — the MCP write contract
 * (`write(...) -> {id, updated_at}`) needs a real row id, never a
 * synthesized one; the app's own `logSelfExplanation` (self-mastery-
 * session-actions.ts) already ignored the old `void` return, so widening
 * this is not a breaking change for it.
 */
export async function submitSelfExplanation(
  client: TypedClient,
  input: { userId: string; lessonId: string; sessionId: string | null; prompt: string; response: string | null }
): Promise<SubmittedSelfExplanation> {
  const { data, error } = await client
    .from("self_explanations")
    .insert({
      // Required by the generated Insert type; overwritten unconditionally by
      // the self_explanations_set_user_id trigger (073) regardless of what's
      // passed, so a caller-supplied value here is never trusted.
      user_id: input.userId,
      lesson_id: input.lessonId,
      session_id: input.sessionId,
      prompt: storable(input.prompt),
      response: input.response === null ? null : storable(input.response),
    })
    .select("id, created_at")
    .single();
  if (error) throw error;
  // P3-03: "draft" is only recorded on a real, non-skipped attempt -- a
  // skip (response: null) means the interstitial was presented but nothing
  // was drafted, so it must not be counted as if it had happened. Sessionless
  // callers (input.sessionId === null, e.g. an MCP-logged reflection with no
  // app-tracked session) have no study_sessions row to attribute it to.
  if (input.sessionId !== null && input.response !== null) {
    await recordStudyMethods(client, input.sessionId, ["draft"]);
  }
  return { id: data.id, createdAt: data.created_at };
}

/**
 * P3-03's bridge for Teach-Back mode (lib/self-mastery/teach-back.ts's
 * evaluateTeachBack): "recite" was named `status: "active"` in
 * study-methods.ts with a real implementedAt citation, but nothing ever
 * called recordStudyMethods with it. evaluateTeachBack is deliberately
 * ephemeral -- no persistence of its own (see its own header) -- so unlike
 * submitSelfExplanation it has no sessionId to attribute "recite" to; and
 * Teach-Back mode is deliberately standalone from this file's own
 * retrieval overlay (components/self-mastery/teach-back-panel.tsx's own
 * header: "Deliberately standalone, not woven into the FSRS retrieval
 * session overlay"), so there is no in-progress BuiltSession to reuse
 * either.
 *
 * This ensures TODAY's session exists (startTodaysSession -- the same
 * idempotent resume-or-create RPC buildTodaysSession itself calls, "safe
 * to call every time the screen mounts" per its own doc; safe here too
 * since this only ever runs after a genuine completed teach-back
 * evaluation, never a passive read) and tags "recite" onto it, same
 * union/never-drops semantics as every other recordStudyMethods call. The
 * standalone UI decision is about interaction flow, not about whether the
 * day's study_sessions bookkeeping row reflects what the user actually did
 * today -- a completion summary reached later the same day should show
 * "recite" the same as if the technique had been used from inside the
 * overlay.
 *
 * Callers should only call this on a genuine "evaluated" outcome (a real
 * explanation AND real gap feedback) -- study-methods.ts's own description
 * of "recite" is "teaching a lesson back... AND getting gap feedback",
 * matching exactly; a too-short/no-key/unavailable/parse-failed attempt
 * produced nothing to count.
 */
export async function recordTeachBackUsage(client: TypedClient, localDate: string): Promise<void> {
  const session = await startTodaysSession(client, localDate);
  await recordStudyMethods(client, session.id, ["recite"]);
}
