import { requirePageUser } from "@/lib/supabase/auth";
import { createClient } from "@/lib/supabase/server";
import { listStories } from "@/lib/self-mastery/stories/store";
import { StoriesView } from "@/components/self-mastery/stories-view";

export const metadata = { title: "Stories · ULM" };

/** The person's own stories. Reading only; opening it makes no AI call. */
export default async function StoriesPage() {
  const user = await requirePageUser();
  return <StoriesView list={await listStories(await createClient(), user.id)} />;
}
