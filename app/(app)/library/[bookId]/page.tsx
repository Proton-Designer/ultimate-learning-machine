import { notFound } from "next/navigation";
import { requirePageUser } from "@/lib/supabase/auth";
import { createClient } from "@/lib/supabase/server";
import { BookDetailView } from "@/components/self-mastery/book-detail-view";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Making an example from the person's world, a story or a ranking waits for their AI provider (one request, 45 s at most). */
export const maxDuration = 60;

/** The tab says which book. Row security gives only the person's own; a title that can't be read leaves the app's name. */
export async function generateMetadata({ params }: { params: Promise<{ bookId: string }> }) {
  const { bookId } = await params;
  if (!UUID_RE.test(bookId)) return {};
  try {
    const supabase = await createClient();
    const { data } = await supabase.from("books").select("title").eq("id", bookId).is("deleted_at", null).maybeSingle();
    return data?.title ? { title: `${data.title} · ULM` } : {};
  } catch {
    return {};
  }
}

/** One book: its lessons, memory strength and processing state. A segment that is not a uuid is a 404, not a database error. */
export default async function BookPage({ params, searchParams }: { params: Promise<{ bookId: string }>; searchParams?: Promise<{ order?: string | string[] }> }) {
  await requirePageUser();
  const { bookId } = await params;
  if (!UUID_RE.test(bookId)) notFound();
  const { order } = (await searchParams) ?? {};
  return <BookDetailView bookId={bookId} libraryHref="/library" listOrder={order === "list"} foundationsOrder={order === "foundations"} />;
}
