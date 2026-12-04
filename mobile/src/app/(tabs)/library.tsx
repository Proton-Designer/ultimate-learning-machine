import { useRouter } from "expo-router";
import { useState } from "react";
import { Pressable, View } from "react-native";

import { Cover, Failed, Row, SignedIn, StrengthBar, useLoad } from "@/components/library/parts";
import { Button, Card, Loading, Screen, T } from "@/components/ui";
import { retryBook } from "@/data/add-book";
import { loadLibrary } from "@/data/library";
import { supabase } from "@/lib/supabase";
import { formatDay } from "@/lib/self-mastery/book-test/dates";
import { loadMasteredBooks } from "@/lib/self-mastery/book-test/store";
import { looksUnclaimed, processingLabel } from "@/lib/self-mastery/ingestion-stage";
import { contentTypeLabel, percentReadSuffix, type LibraryBook } from "@/lib/self-mastery/types";
import { space } from "@/lib/theme";

const ON_THE_WEB = "Stories, search, asking your library and sharing are in the web app for now.";

function statusLine(book: LibraryBook, now: Date): string {
  if (book.status === "failed") return "Couldn't process";
  if (looksUnclaimed(book.stage, new Date(book.createdAt), now)) return "Not yet started";
  return book.status === "uploading" ? "Uploading…" : processingLabel(book.stage, book.progressPct);
}

async function read(userId: string) {
  const books = await loadLibrary(supabase, userId);
  const ready = books.filter((b) => b.status === "ready").map((b) => b.id);
  const timezone = await supabase.from("profiles").select("timezone").eq("user_id", userId).maybeSingle();
  const mastered = await loadMasteredBooks(supabase, userId, ready).catch(() => null);
  return { books, mastered, timeZone: timezone.data?.timezone || "UTC", now: new Date() };
}

function Library({ userId }: { userId: string }) {
  const router = useRouter();
  const [state, reload] = useLoad(() => read(userId), userId);
  return (
    <Screen>
      <View style={{ gap: space(1) }}>
        <T tone="title">Library</T>
        <T tone="muted">Your books and what you remember from them.</T>
      </View>
      <Button title="Add a book" onPress={() => router.push("/add-book")} />
      {state.status === "loading" ? <Loading /> : null}
      {state.status === "failed" ? <Failed words="Your library couldn't be loaded just now." onRetry={reload} /> : null}
      {state.status === "ok" ? (
        <>
          {state.data.mastered === null ? <T tone="muted">Mastered marks couldn&apos;t be loaded just now.</T> : null}
          {state.data.books.length === 0 ? (
            <Card>
              <T tone="heading">Your library is empty</T>
              <T tone="muted">Books you add show up here with their lessons and how well you remember them.</T>
            </Card>
          ) : (
            state.data.books.map((book) => (
              <Card key={book.id}>
                <Pressable accessibilityRole="button" accessibilityLabel={book.title} onPress={() => router.push(`/book/${book.id}`)} style={{ gap: space(3) }}>
                  <View style={{ flexDirection: "row", gap: space(3), alignItems: "center" }}>
                    <Cover title={book.title} hue={book.coverHue} />
                    <View style={{ flex: 1 }}>
                      <T numberOfLines={2}>{book.title}</T>
                      {book.author ? (
                        <T tone="small" numberOfLines={1}>
                          {book.author}
                        </T>
                      ) : null}
                    </View>
                  </View>
                  {book.status === "ready" ? (
                    <>
                      <T tone="small">
                        {contentTypeLabel(book.readerSource, true, book.readerSourceUrl)} · {book.lessonCount} lesson{book.lessonCount === 1 ? "" : "s"}
                        {percentReadSuffix(book.readProgress?.pct)}
                      </T>
                      <StrengthBar value={book.memoryStrength} />
                      {state.data.mastered?.has(book.id) ? <T tone="small">Mastered · {formatDay(state.data.mastered.get(book.id)!, state.data.timeZone)}</T> : null}
                    </>
                  ) : (
                    <T tone="small">{statusLine(book, state.data.now)}</T>
                  )}
                </Pressable>
                {book.status === "failed" && book.errorMessage ? <T tone="small">{book.errorMessage}</T> : null}
                {book.status === "failed" ? <RetryButton bookId={book.id} onDone={reload} /> : null}
                {book.canRead ? (
                  <Button
                    title={book.readProgress ? (book.readProgress.pct ? `Continue · ${book.readProgress.pct}%` : "Continue") : "Read"}
                    variant="outline"
                    onPress={() => router.push(`/read/${book.id}`)}
                  />
                ) : null}
              </Card>
            ))
          )}
          {state.data.books.some((b) => b.status === "ready") ? <Row title="Concept map" line="Every idea from your books in one list." onPress={() => router.push("/concepts")} /> : null}
          <T tone="small">{ON_THE_WEB}</T>
          <Button title="Refresh" variant="ghost" onPress={reload} />
        </>
      ) : null}
    </Screen>
  );
}

/** "Try again" on a book that couldn't be processed (the web's retry, through the phone route). */
function RetryButton({ bookId, onDone }: { bookId: string; onDone: () => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <>
      {error ? <T tone="error">{error}</T> : null}
      <Button
        title="Try again"
        variant="outline"
        busy={busy}
        onPress={async () => {
          setBusy(true);
          setError(null);
          const r = await retryBook(bookId);
          setBusy(false);
          if (r.ok) onDone();
          else setError(r.message);
        }}
      />
    </>
  );
}

export default function LibraryTab() {
  return <SignedIn>{(userId) => <Library userId={userId} />}</SignedIn>;
}
