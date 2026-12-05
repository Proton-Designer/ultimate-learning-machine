import { requirePageUser } from "@/lib/supabase/auth";
import { createClient } from "@/lib/supabase/server";
import { bookIdeas, listReadyBooks, listRoutes } from "@/lib/self-mastery/palaces/store";
import { PalaceBuilder } from "@/components/palaces/palace-builder";
import { BuilderPage } from "@/components/palaces/builder-page";

export const metadata = { title: "New palace · ULM" };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Builds a palace: a book's ideas or the person's own list, put on one of their routes. `?book=` picks the book. */
export default async function NewPalacePage({ searchParams }: { searchParams: Promise<{ book?: string | string[] }> }) {
  const { book } = await searchParams;
  const bookId = typeof book === "string" && UUID.test(book) ? book : null;
  const user = await requirePageUser();
  const client = await createClient();
  const [routes, books] = await Promise.all([listRoutes(client, user.id), listReadyBooks(client, user.id).catch(() => [])]);
  const chosen = bookId ? await bookIdeas(client, user.id, bookId).catch(() => null) : null;
  return (
    <BuilderPage available={routes.available}>
      <PalaceBuilder
        routes={routes.routes.filter((r) => r.placeCount > 0).map((r) => ({ id: r.id, name: r.name, placeCount: r.placeCount, kind: r.kind, learned: r.learnedAt !== null }))}
        books={books}
        book={chosen && bookId ? { id: bookId, title: chosen.title, ideas: chosen.ideas.map((i) => ({ title: i.title, tier: i.tier })) } : null}
      />
    </BuilderPage>
  );
}
