import { notFound } from "next/navigation";
import { getProfile, requirePageUser } from "@/lib/supabase/auth";
import { createClient } from "@/lib/supabase/server";
import { hasUsableIngestionKey } from "@/lib/ai/gateway";
import { loadRecall, loadRecallBook, type Recall, type RecallBook } from "@/lib/self-mastery/recall/store";
import { RecallCompare } from "@/components/self-mastery/recall-compare";
import { RecallFailed, RecallView } from "@/components/self-mastery/recall-view";

export const metadata = { title: "Free recall · ULM" };

/** An AI suggestion waits for the person's provider (one request, 45 s at most). */
export const maxDuration = 60;

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Free recall of one book. Without ?r the page holds the writing box and the dates of earlier recalls, and no idea of the book; with ?r=<recall> it shows
 * that recall beside the book's ideas. Reading only: opening it makes no AI call. A failed read is said as a failure, never as "none".
 */
export default async function RecallPage({ params, searchParams }: { params: Promise<{ bookId: string }>; searchParams: Promise<{ r?: string | string[] }> }) {
  const user = await requirePageUser();
  const { bookId } = await params;
  const { r } = await searchParams;
  if (!UUID_RE.test(bookId) || (r !== undefined && (typeof r !== "string" || !UUID_RE.test(r)))) notFound();

  let book: RecallBook | null;
  let recall: Recall | null = null;
  let timezone = "UTC";
  let hasKey = false;
  try {
    const client = await createClient();
    timezone = (await getProfile())?.timezone ?? "UTC";
    book = await loadRecallBook(client, user.id, bookId);
    if (book?.available && r !== undefined) {
      recall = await loadRecall(client, user.id, bookId, r);
      // a failed key check only hides the AI button
      hasKey = (await hasUsableIngestionKey(client, user.id).catch(() => ({ usable: false }))).usable;
    }
  } catch {
    return <RecallFailed bookId={bookId} />;
  }
  if (!book || (book.available && r !== undefined && !recall)) notFound();
  return (
    <RecallView book={book} userId={user.id} timezone={timezone}>
      {recall ? <RecallCompare key={recall.id} recall={recall} hasKey={hasKey} /> : null}
    </RecallView>
  );
}
