import { notFound } from "next/navigation";
import { requirePageUser } from "@/lib/supabase/auth";
import { BookDetailView } from "@/components/self-mastery/book-detail-view";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Making an example from the person's world, a story or a ranking waits for their AI provider (one request, 45 s at most). */
export const maxDuration = 60;

/** One book: its lessons, memory strength and processing state. A segment that is not a uuid is a 404, not a database error. */
export default async function BookPage({ params, searchParams }: { params: Promise<{ bookId: string }>; searchParams?: Promise<{ order?: string | string[] }> }) {
  await requirePageUser();
  const { bookId } = await params;
  if (!UUID_RE.test(bookId)) notFound();
  const { order } = (await searchParams) ?? {};
  return <BookDetailView bookId={bookId} libraryHref="/library" listOrder={order === "list"} foundationsOrder={order === "foundations"} />;
}
