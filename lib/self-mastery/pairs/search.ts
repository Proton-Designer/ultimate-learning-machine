import "server-only";
import { randomUUID } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { gatewayChat } from "@/lib/ai/gateway";
import type { Database } from "@/lib/supabase/database.types";
import { findLessons, type ComparedLesson } from "@/lib/self-mastery/compare/compare";
import { buildConcepts, type Concept } from "@/lib/self-mastery/concepts/build-concepts";
import { fetchConceptLibrary } from "@/lib/self-mastery/concepts/fetch-concepts";
import { loadVerdicts } from "@/lib/self-mastery/concepts/matches";
import { pairKey } from "@/lib/self-mastery/concepts/verdicts";
import { printOf, sideOf } from "./print";
import { SYSTEM_PROMPT, candidatePairs, pickPairs, questionFor, readAnswer, type Side } from "./rules";
import { claimSearch, loadPairs, releaseSearch, savePairs, type SavedPair } from "./store";

type TypedClient = SupabaseClient<Database>;

/**
 * "Look for disagreement": ONE request to the person's own AI about a few pairs of ideas from different books, only on their button press, inside their
 * monthly limit; one at a time per person (claim_pair_search); saved only when the whole answer can be read and quotes nothing that was not sent.
 */

export const FEATURE = "self-mastery-pair-compare";
export const TIMEOUT_MS = 45_000;
/** Ids travel in the address of a read. */
const IDS_PER_READ = 100;

export const WORDS = {
  unread: "Your ideas couldn't be read just now. Nothing was sent.",
  none: "No pair of ideas from different books looked close enough in topic. Nothing was sent.",
  no_more: "No further pair of ideas from different books looked close enough in topic. Nothing was sent.",
  not_set_up: "Looking for disagreement isn't set up on this server yet. Nothing was sent.",
  busy: "A search is already running. Nothing more was sent: reload in a minute to see it.",
  claim_failed: "ULM couldn't start the search just now. Nothing was sent.",
  no_key: "This needs your own AI key. You can add one in Settings. Nothing was sent.",
  not_sent: "The request couldn't be sent just now (your AI settings or spend record couldn't be read). Nothing was sent.",
  no_answer: "Your AI provider didn't give an answer. Nothing was saved.",
  not_whole: "Your AI's answer didn't give a verdict and two reasons for every pair, quoting only what was sent. Nothing was saved.",
  lost: "A newer request took over. This answer wasn't saved: reload to see what is there.",
  changed: "The ideas changed while your AI was answering. Nothing was saved: reload the map.",
  save_unknown: "We couldn't tell whether the answer was saved. Reload to see.",
} as const;

const pairsLooked = (n: number) => `${n} ${n === 1 ? "pair" : "pairs"}`;
export const lookedWords = (looked: number, more: number) =>
  `Looked at ${pairsLooked(looked)}. ${more > 0 ? `${more} other close ${more === 1 ? "pair wasn't" : "pairs weren't"} looked at: press again for the next ones.` : "No other close pair is waiting; pairs that didn't look close in topic weren't looked at."}`;

export type SearchResult = { status: "saved"; message: string } | { status: "failed"; message: string };
const failed = (message: string): SearchResult => ({ status: "failed", message });

async function readLessons(client: TypedClient, userId: string, ids: readonly string[]) {
  const found = new Map<string, ComparedLesson>();
  for (let from = 0; from < ids.length; from += IDS_PER_READ) for (const [id, l] of await findLessons(client, userId, ids.slice(from, from + IDS_PER_READ))) found.set(id, l);
  return found;
}

export interface ShownPair extends SavedPair {
  sides: { lessonId: string; bookId: string; bookTitle: string; title: string; reason: string }[];
}

/**
 * The saved answers that still stand: both ideas still there, of two books, not (now) one entry of the map, and both reading exactly as what was sent.
 * Disagreements first, then partly, agree, not comparable; the newest first within each.
 */
export async function standingPairs(client: TypedClient, userId: string, saved: readonly SavedPair[], concepts: readonly Concept[]): Promise<ShownPair[]> {
  if (saved.length === 0) return [];
  const lessons = await readLessons(client, userId, [...new Set(saved.flatMap((p) => [p.a, p.b]))]);
  const entry = new Map(concepts.flatMap((c) => c.sources.map((s) => [s.lessonId, c.id] as const)));
  const order = { disagree: 0, partly: 1, agree: 2, not_comparable: 3 } as const;
  return saved
    .flatMap((p) => {
      const x = lessons.get(p.a);
      const y = lessons.get(p.b);
      if (!x || !y || x.bookId === y.bookId) return [];
      if (entry.get(p.a) !== undefined && entry.get(p.a) === entry.get(p.b)) return [];
      if (printOf(sideOf(x)) !== p.printA || printOf(sideOf(y)) !== p.printB) return [];
      const side = (l: ComparedLesson, reason: string) => ({ lessonId: l.lessonId, bookId: l.bookId, bookTitle: l.bookTitle, title: l.title, reason });
      return [{ ...p, sides: [side(x, p.reasonA), side(y, p.reasonB)] }];
    })
    .sort((p, q) => order[p.verdict] - order[q.verdict] || (p.comparedAt < q.comparedAt ? 1 : p.comparedAt > q.comparedAt ? -1 : 0));
}

export async function findDisagreement(client: TypedClient, userId: string, newClaim: () => string = randomUUID): Promise<SearchResult> {
  // everything that can stop it is looked at BEFORE anything is paid for
  let pairs: { a: { id: string; side: Side }; b: { id: string; side: Side } }[];
  let more: number;
  let lookedBefore = false;
  try {
    const { lessons } = await fetchConceptLibrary(client, userId);
    const [matches, saved] = await Promise.all([loadVerdicts(client, userId), loadPairs(client, userId)]);
    if (!saved.available) return failed(WORDS.not_set_up);
    const concepts = buildConcepts(lessons, matches.verdicts);
    const answered = new Set((await standingPairs(client, userId, saved.pairs, concepts)).map((p) => pairKey(p.a, p.b)));
    lookedBefore = answered.size > 0;
    const candidates = candidatePairs(lessons, concepts, answered);
    const picked = pickPairs(candidates);
    more = candidates.length - picked.length;
    const read = await readLessons(client, userId, picked.flatMap((p) => [p.a, p.b]));
    pairs = picked.flatMap((p) => {
      const x = read.get(p.a);
      const y = read.get(p.b);
      return x && y ? [{ a: { id: p.a, side: sideOf(x) }, b: { id: p.b, side: sideOf(y) } }] : [];
    });
  } catch {
    return failed(WORDS.unread);
  }
  if (pairs.length === 0) return failed(lookedBefore ? WORDS.no_more : WORDS.none);

  const claim = newClaim();
  try {
    const got = await claimSearch(client, claim);
    if (got !== "claimed") return failed(WORDS[got]);
  } catch {
    return failed(WORDS.claim_failed);
  }
  /** After a request that saved nothing. If even this fails, the claim runs out by itself in 2 minutes. */
  const nothing = async (message: string) => {
    await releaseSearch(client, claim).catch(() => {});
    return failed(message);
  };

  const sent = pairs.map((p) => ({ a: p.a.side, b: p.b.side }));
  let reply: Awaited<ReturnType<typeof gatewayChat>>;
  try {
    reply = await gatewayChat(
      client,
      userId,
      FEATURE,
      [
        { role: "system", content: SYSTEM_PROMPT },
        { role: "user", content: questionFor(sent) },
      ],
      // one press, one request: no silent second try
      { json: true, maxTokens: 300 + 220 * sent.length, temperature: 0.2, timeoutMs: TIMEOUT_MS, retry: { maxAttempts: 1 } },
    );
  } catch {
    return nothing(WORDS.no_answer);
  }
  if (!reply.ok) {
    if (reply.monthlyCapBlocked) return nothing(`${reply.message ?? "You've reached your AI budget this month."} Nothing was sent.`);
    if (reply.noKey) return nothing(WORDS.no_key);
    return nothing(reply.attempts === undefined ? WORDS.not_sent : WORDS.no_answer);
  }
  const read = reply.content ? readAnswer(reply.content, sent) : null;
  if (!read) return nothing(WORDS.not_whole);

  try {
    const status = await savePairs(
      client,
      claim,
      pairs.map((p, i) => ({ lesson_a: p.a.id, lesson_b: p.b.id, verdict: read[i]!.verdict, reason_a: read[i]!.a, reason_b: read[i]!.b, print_a: printOf(p.a.side), print_b: printOf(p.b.side) })),
    );
    if (status === "saved") return { status: "saved", message: lookedWords(pairs.length, more) };
    if (status === "lost") return failed(WORDS.lost);
    return nothing(WORDS.changed);
  } catch {
    return nothing(WORDS.save_unknown);
  }
}
