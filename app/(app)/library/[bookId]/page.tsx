import { notFound } from "next/navigation";
import { requirePageUser } from "@/lib/supabase/auth";
import { BookDetailView } from "@/components/self-mastery/book-detail-view";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** One book: its lessons, memory strength and processing state. A segment that is not a uuid is a 404, not a database error. */
export default async function BookPage({ params }: { params: Promise<{ bookId: string }> }) {
  await requirePageUser();
  const { bookId } = await params;
  if (!UUID_RE.test(bookId)) notFound();
  return <BookDetailView bookId={bookId} libraryHref="/library" />;
}
