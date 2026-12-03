import { notFound } from "next/navigation";
import { BookTestView } from "@/components/self-mastery/book-test-view";
import { loadTestPage } from "@/lib/self-mastery/book-test/store";
import { getProfile, requirePageUser } from "@/lib/supabase/auth";
import { createClient } from "@/lib/supabase/server";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const metadata = { title: "Final test · ULM" };

/** A book's final test. Opening it starts nothing and saves nothing; only the person's own ready book out of the bin has one. */
export default async function BookTestPage({ params }: { params: Promise<{ bookId: string }> }) {
  const user = await requirePageUser();
  const { bookId } = await params;
  if (!UUID_RE.test(bookId)) notFound();
  const test = await loadTestPage(await createClient(), user.id, bookId);
  if (!test) notFound();
  return <BookTestView bookId={bookId} test={test} timeZone={(await getProfile())?.timezone ?? "UTC"} />;
}
