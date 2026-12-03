import { requirePageUser } from "@/lib/supabase/auth";
import { createClient } from "@/lib/supabase/server";
import { buildFeed } from "@/lib/self-mastery/feed/build-feed";
import { FeedScreen } from "@/components/feed/feed-screen";

export const metadata = { title: "Feed · ULM" };

export default async function FeedPage() {
  const user = await requirePageUser();
  const supabase = await createClient();
  // a failure here is shown by the shared error screen of the app (app/(app)/error.tsx): plain words, no raw error text
  const items = await buildFeed(supabase, user.id);
  return <FeedScreen items={items} />;
}
