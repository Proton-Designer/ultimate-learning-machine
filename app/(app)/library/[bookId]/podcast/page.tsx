import { notFound } from "next/navigation";
import { requirePageUser } from "@/lib/supabase/auth";
import { createClient } from "@/lib/supabase/server";
import { loadPodcast, type Podcast } from "@/lib/self-mastery/podcast/store";
import { PodcastFailed, PodcastView } from "@/components/self-mastery/podcast-view";

export const metadata = { title: "Podcast · ULM" };

/** Making a part waits for the person's AI provider (one request, 45 s at most). */
export const maxDuration = 60;

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** A book's podcast. Reading only; opening it makes no AI call. A failed read is said as a failure, never as "nothing yet". */
export default async function PodcastPage({ params }: { params: Promise<{ bookId: string }> }) {
  const user = await requirePageUser();
  const { bookId } = await params;
  if (!UUID_RE.test(bookId)) notFound();
  let podcast: Podcast | null;
  try {
    podcast = await loadPodcast(await createClient(), user.id, bookId);
  } catch {
    return <PodcastFailed bookId={bookId} />;
  }
  if (!podcast) notFound();
  return <PodcastView podcast={podcast} />;
}
