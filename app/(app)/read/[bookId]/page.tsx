import { notFound } from "next/navigation";
import { parseFindPhrase } from "@/lib/reader/find-word";
import { parseStartAt } from "@/lib/reader/start-at";
import { ReaderLoader } from "@/components/reader/reader-loader";
import { ReaderChrome } from "@/components/reader/reader-chrome";
import { getReaderBootstrapCore } from "@/lib/reader/server/core";
import { requirePageUser, requireUser } from "@/lib/supabase/auth";

export const metadata = { title: "Reader · ULM" };

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const BACK_HREF = "/library";

/**
 * The reading page of ONE book. The person comes from the session, never from the address: the book id in the address is only
 * a request, and a book that is not theirs (or is hidden) is "not found". Only plain values cross to the client component.
 */
export default async function ReaderPage({
  params,
  searchParams,
}: {
  params: Promise<{ bookId: string }>;
  searchParams: Promise<{ at?: string | string[]; find?: string | string[] }>;
}) {
  await requirePageUser();
  const { bookId } = await params;
  const { at: atParam, find: findParam } = await searchParams;
  const startAt = parseStartAt(atParam);
  const find = parseFindPhrase(findParam);
  // A non-uuid reaching the database would be an error page, not a "not found".
  if (!UUID_RE.test(bookId)) notFound();

  const { supabase, userId } = await requireUser();
  const result = await getReaderBootstrapCore(supabase, userId, bookId);
  if (!result.ok) notFound();
  const { bootstrap } = result;

  return (
    <ReaderChrome>
      <ReaderLoader
        bookId={bookId}
        backHref={BACK_HREF}
        title={bootstrap.book.title}
        status={bootstrap.book.readerStatus}
        docUrl={bootstrap.docUrl}
        docVersion={bootstrap.book.docVersion}
        position={bootstrap.position ? { wordIndex: bootstrap.position.wordIndex, clientUpdatedAt: bootstrap.position.clientUpdatedAt } : null}
        settings={bootstrap.settings}
        highlights={bootstrap.highlights}
        startAt={startAt}
        find={find}
      />
    </ReaderChrome>
  );
}
