import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/supabase/database.types";
import { fetchFeedLessons } from "@/lib/self-mastery/feed/build-feed";
import { fetchQueueEntries, hydrateQueueCards } from "@/lib/self-mastery/session/build-session";
import { listStories } from "@/lib/self-mastery/stories/store";
import { HOSTS } from "@/lib/self-mastery/podcast/script";
import { listNewestParts } from "@/lib/self-mastery/podcast/store";

type TypedClient = SupabaseClient<Database>;

/** What "Use without internet" keeps in the browser (card F23). public/sw.js shows it; the two must agree on these names. */
export interface OfflinePack {
  /** Whose it is: another person's sign-in removes it. */
  owner: string;
  madeAt: string;
  ideas: { title: string; why: string | null; action: string | null; book: string }[];
  stories: { title: string; story: string; book: string }[];
  /** The newest podcast parts, as text. Missing in a pack kept before parts were kept. */
  podcasts?: { title: string; book: string; lines: { who: string; text: string }[] }[];
  /** Cards due when it was made, WITH their answers: without a line they can't be asked for after the try. `id` is missing in a pack kept before ratings could be saved. */
  cards: { id?: string; prompt: string; answer: string }[];
}

export const PACK_STORIES = 20;
export const PACK_PODCASTS = 10;
export const PACK_CARDS = 20;

/** The person's own ideas, stories, podcast parts and due cards. Any failed read throws: half a pack is never handed out as a whole one. */
export async function buildOfflinePack(client: TypedClient, userId: string, now: Date = new Date()): Promise<OfflinePack> {
  const [ideas, stories, parts, entries] = await Promise.all([
    fetchFeedLessons(client as never, userId),
    listStories(client, userId),
    listNewestParts(client, userId, PACK_PODCASTS),
    fetchQueueEntries(client as never, { limitDue: PACK_CARDS, limitNew: 0 }),
  ]);
  const due = await hydrateQueueCards(client as never, entries.filter((e) => e.reason === "due" || e.reason === "warm_up").slice(0, PACK_CARDS));
  const answers = new Map<string, string>();
  if (due.length > 0) {
    const { data, error } = await client.from("cards").select("id, answer").eq("user_id", userId).in("id", due.map((c) => c.id));
    if (error) throw error;
    for (const c of data ?? []) answers.set(c.id, c.answer);
  }
  return {
    owner: userId,
    madeAt: now.toISOString(),
    ideas: ideas.map((l) => ({ title: l.title, why: l.why, action: l.action, book: l.bookTitle })),
    stories: stories.stories.slice(0, PACK_STORIES).map((s) => ({ title: s.title, story: s.story, book: s.bookTitle })),
    podcasts: parts.map((part) => ({ title: part.title, book: part.bookTitle, lines: part.lines.map((l) => ({ who: HOSTS[l.speaker], text: l.text })) })),
    cards: due.flatMap((c) => (answers.has(c.id) ? [{ id: c.id, prompt: c.prompt, answer: answers.get(c.id)! }] : [])),
  };
}
