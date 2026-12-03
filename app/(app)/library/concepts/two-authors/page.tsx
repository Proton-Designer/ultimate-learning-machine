import { requirePageUser } from "@/lib/supabase/auth";
import { createClient } from "@/lib/supabase/server";
import { hasUsableIngestionKey } from "@/lib/ai/gateway";
import { loadFinishedBooks, type FinishedBook } from "@/lib/self-mastery/two-authors/books";
import { TwoAuthorsView } from "@/components/self-mastery/two-authors-view";

export const metadata = { title: "Two books on one problem · ULM" };
/** The action waits for the person's provider (one request, 45 s at most). */
export const maxDuration = 60;

/** Opening the page reads the person's finished books; it makes no AI call. */
export default async function TwoAuthorsPage() {
  const user = await requirePageUser();
  let books: FinishedBook[] | null = null;
  let noKey = false;
  try {
    const client = await createClient();
    books = await loadFinishedBooks(client, user.id);
    // only a certain "no key" is said up front; a failed check leaves the button, and the answer to a press says what is wrong
    noKey = await hasUsableIngestionKey(client, user.id).then(
      (k) => !k.usable && k.providerLabel !== undefined,
      () => false,
    );
  } catch {
    books = null;
  }
  return <TwoAuthorsView books={books} noKey={noKey} />;
}
