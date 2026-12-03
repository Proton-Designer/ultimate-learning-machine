import { requirePageUser } from "@/lib/supabase/auth";
import { createClient } from "@/lib/supabase/server";
import { buildFeed } from "@/lib/self-mastery/feed/build-feed";
import { loadAllRankings, NO_RANKINGS } from "@/lib/self-mastery/ranking/store";
import { loadAllNeeds } from "@/lib/self-mastery/foundations/store";
import { FeedScreen } from "@/components/feed/feed-screen";

export const metadata = { title: "Feed · ULM" };

export default async function FeedPage() {
  const user = await requirePageUser();
  const supabase = await createClient();
  // a failure here is shown by the shared error screen of the app (app/(app)/error.tsx): plain words, no raw error text
  // the AI rankings only change the order: without them the feed still stands, and says so
  const rankings = await loadAllRankings(supabase, user.id).catch(() => null);
  const needs = await loadAllNeeds(supabase, user.id).catch(() => null);
  const items = await buildFeed(supabase, user.id, rankings ?? NO_RANKINGS, needs ?? new Map());
  return <FeedScreen items={items} rankingsFailed={rankings === null} foundationsFailed={needs === null} />;
}
