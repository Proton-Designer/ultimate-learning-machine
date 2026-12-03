import { TIER_WORDS, type Tier } from "@/lib/self-mastery/ranking/rules";
import { VECTOR_WORD_FLOOR, overlap, prepare, sameIdea, type Prepared } from "./similarity";
import { pairKey, type Verdicts } from "./verdicts";

/**
 * The concept map (card F3): the person's lessons from all their books, with the same idea from DIFFERENT books put into one entry. Pure; no AI call.
 * Lessons of one book are never merged with each other (the book pipeline already removed its own repeats). A lesson joins an entry only if it matches EVERY
 * lesson already in it, so a chain of "nearly the same" cannot pull two different ideas together. Nothing is thrown away: every entry lists each book's own
 * wording, quote and lesson.
 */

export interface LessonIdea {
  lessonId: string;
  bookId: string;
  bookTitle: string;
  title: string;
  /** One plain sentence: the lesson's core claim, or failing that why it works. May be empty. */
  claim: string;
  quote: string;
  page: number | null;
  /** The stored passage the quote is in, and, in a transcript, when the quote is said ("2:05"). */
  chunkId?: string;
  time?: string | null;
  /** The place on its book's lesson list (lower comes first), the order the book page lists them in. NOT the order of the book: see merge.ts. */
  rank: number;
  vector: number[] | null;
  vectorModel: string | null;
  /** The group the person's AI put this lesson in, when its book has been ranked (card F16). */
  tier?: Tier;
  /** Its book has been ranked: a lesson without a group was added afterwards. */
  rankedBook?: boolean;
}

export interface ConceptSource {
  lessonId: string;
  bookId: string;
  bookTitle: string;
  title: string;
  claim: string;
  quote: string;
  page: number | null;
  /** When the quote is said in a transcript ("2:05"), where its passage holds times and there is no page. */
  time?: string | null;
  /** 1-based place of this lesson on its book's lesson list, and how many lessons the list shows. Not a place in the book. */
  position: number;
  of: number;
}

export interface Concept {
  /** Stable key: the lesson that gives the entry its name. */
  id: string;
  name: string;
  sentence: string;
  sources: ConceptSource[];
  bookCount: number;
  core: boolean;
  /** One line saying why it is ranked where it is. */
  why: string;
  /** How the books were joined; null for an idea found in one book. "ai": at least one pair is joined only because the person's AI said so. */
  joinedBy: "words" | "meaning" | "ai" | null;
}

/** The share of a book's lesson list, from the top, that counts as core when no other book has the idea and its book has no ranking. */
export const CORE_SHARE = 0.2;

interface Member {
  prepared: Prepared;
  lesson: LessonIdea;
  position: number;
  of: number;
}

interface Group {
  members: Member[];
  books: Set<string>;
  meaning: boolean;
  ai: boolean;
}

const NO_VERDICTS: Verdicts = new Map();

/** A saved answer comes before the rules: "not the same" keeps two lessons apart, the AI's "same" joins them. */
function judge(a: Member, b: Member, verdicts: Verdicts): "words" | "meaning" | "ai" | null {
  const saved = verdicts.get(pairKey(a.lesson.lessonId, b.lesson.lessonId));
  if (saved && !saved.same) return null;
  return sameIdea(a.prepared, b.prepared) ?? (saved?.same ? "ai" : null);
}

const place = (m: Member) => (m.position - 1) / m.of;
const byText = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

function placed(lessons: readonly LessonIdea[]): Member[] {
  const perBook = new Map<string, LessonIdea[]>();
  for (const l of lessons) {
    const list = perBook.get(l.bookId);
    if (list) list.push(l);
    else perBook.set(l.bookId, [l]);
  }
  const out: Member[] = [];
  for (const list of perBook.values()) {
    list.sort((a, b) => a.rank - b.rank || byText(a.lessonId, b.lessonId));
    list.forEach((lesson, i) => out.push({ prepared: prepare({ title: lesson.title, claim: lesson.claim, vector: lesson.vector, vectorModel: lesson.vectorModel }), lesson, position: i + 1, of: list.length }));
  }
  // highest on its own book's lesson list first, so the best placed lesson starts an entry; ties by id so the map is the same on every load
  return out.sort((a, b) => place(a) - place(b) || byText(a.lesson.bookId, b.lesson.bookId) || byText(a.lesson.lessonId, b.lesson.lessonId));
}

/**
 * Which entries are worth comparing with a lesson. Both ways of matching need a minimum share of common words (and identical wording has them all), and a
 * lesson must match an entry's first lesson, so an entry whose first lesson shares too few words can be skipped without changing any result. This keeps a large
 * library (thousands of lessons) quick.
 */
function candidates(m: Member, byWord: Map<string, number[]>, wordless: Map<string, number[]>): number[] {
  const content = m.prepared.content;
  if (content.size === 0) return wordless.get(m.prepared.exact) ?? [];
  const shared = new Map<number, number>();
  for (const word of content) for (const i of byWord.get(word) ?? []) shared.set(i, (shared.get(i) ?? 0) + 1);
  const need = Math.ceil(VECTOR_WORD_FLOOR * content.size);
  return [...shared].filter(([, count]) => count >= need).map(([i]) => i).sort((a, b) => a - b);
}

function addTo(index: Map<string, number[]>, key: string, i: number) {
  const list = index.get(key);
  if (list) list.push(i);
  else index.set(key, [i]);
}

/** lesson id -> the lessons a saved "same" answer pairs it with. */
function partners(verdicts: Verdicts): Map<string, string[]> {
  const out = new Map<string, string[]>();
  for (const [key, v] of verdicts) {
    if (!v.same) continue;
    const [x, y] = key.split(" ") as [string, string];
    for (const [from, to] of [[x, y], [y, x]] as const) {
      const list = out.get(from);
      if (list) list.push(to);
      else out.set(from, [to]);
    }
  }
  return out;
}

function group(members: Member[], verdicts: Verdicts): Group[] {
  const groups: Group[] = [];
  const byWord = new Map<string, number[]>();
  const wordless = new Map<string, number[]>();
  const paired = partners(verdicts);
  const groupOf = new Map<string, number>();
  for (const m of members) {
    let best: { index: number; group: Group; score: number; meaning: boolean; ai: boolean } | null = null;
    const byAnswer = (paired.get(m.lesson.lessonId) ?? []).flatMap((id) => groupOf.get(id) ?? []);
    const worth = byAnswer.length === 0 ? candidates(m, byWord, wordless) : [...new Set([...candidates(m, byWord, wordless), ...byAnswer])].sort((x, y) => x - y);
    for (const i of worth) {
      const g = groups[i]!;
      if (g.books.has(m.lesson.bookId)) continue;
      let score = 0;
      let meaning = false;
      let ai = false;
      let all = true;
      for (const other of g.members) {
        const how = judge(other, m, verdicts);
        if (how === null) {
          all = false;
          break;
        }
        meaning ||= how === "meaning";
        ai ||= how === "ai";
        score += overlap(other.prepared.content, m.prepared.content);
      }
      if (!all) continue;
      score /= g.members.length;
      if (!best || score > best.score) best = { index: i, group: g, score, meaning, ai };
    }
    if (best) {
      best.group.members.push(m);
      best.group.books.add(m.lesson.bookId);
      best.group.meaning ||= best.meaning;
      best.group.ai ||= best.ai;
      groupOf.set(m.lesson.lessonId, best.index);
    } else {
      for (const word of m.prepared.content) addTo(byWord, word, groups.length);
      if (m.prepared.content.size === 0) addTo(wordless, m.prepared.exact, groups.length);
      groupOf.set(m.lesson.lessonId, groups.length);
      groups.push({ members: [m], books: new Set([m.lesson.bookId]), meaning: false, ai: false });
    }
  }
  return groups;
}

function toConcept(g: Group): Concept & { bestPlace: number } {
  const members = [...g.members].sort((a, b) => place(a) - place(b) || byText(a.lesson.bookId, b.lesson.bookId));
  const lead = members[0]!;
  const bookCount = g.books.size;
  const nearTop = lead.position <= Math.ceil(lead.of * CORE_SHARE);
  // the person's AI ranking of that book, when there is one, decides instead of the list place
  const tier = lead.lesson.tier;
  const core = bookCount > 1 || (tier ? tier === "core" : nearTop);
  // The words speak of the LIST, never of the book: the order behind it (lessons.rank) is not where an idea stands in the book, and in a book whose ideas
  // were all kept it was not a choice of what comes first either (merge.ts, clusterAndRank).
  const list = `the lesson list of ${lead.lesson.bookTitle}`;
  const byPlace = nearTop ? `Core: near the top of ${list} (number ${lead.position} of ${lead.of}).` : `One book: number ${lead.position} of ${lead.of} on ${list}.`;
  const byAi = tier === "core" ? `Core: your AI ranked it core in ${lead.lesson.bookTitle}.` : tier ? `One book: your AI ranked it ${TIER_WORDS[tier].toLowerCase()} in ${lead.lesson.bookTitle}.` : null;
  const why = bookCount > 1 ? `Core: ${bookCount} of your books say it.` : (byAi ?? `${byPlace}${lead.lesson.rankedBook ? " It was added after that book was ranked." : ""}`);
  return {
    id: lead.lesson.lessonId,
    name: lead.lesson.title,
    sentence: lead.lesson.claim,
    sources: members.map((m) => ({
      lessonId: m.lesson.lessonId,
      bookId: m.lesson.bookId,
      bookTitle: m.lesson.bookTitle,
      title: m.lesson.title,
      claim: m.lesson.claim,
      quote: m.lesson.quote,
      page: m.lesson.page,
      time: m.lesson.time ?? null,
      position: m.position,
      of: m.of,
    })),
    bookCount,
    core,
    why,
    joinedBy: bookCount > 1 ? (g.ai ? "ai" : g.meaning ? "meaning" : "words") : null,
    bestPlace: place(lead),
  };
}

/** Core ideas first: ideas in more books, then the other core ones, then the rest; within each, nearest the top of their book's lesson list first. */
export function buildConcepts(lessons: readonly LessonIdea[], verdicts: Verdicts = NO_VERDICTS): Concept[] {
  return group(placed(lessons), verdicts)
    .map(toConcept)
    .sort((a, b) => b.bookCount - a.bookCount || Number(b.core) - Number(a.core) || a.bestPlace - b.bestPlace || byText(a.name, b.name) || byText(a.id, b.id))
    .map(({ bestPlace: _bestPlace, ...concept }) => concept);
}
