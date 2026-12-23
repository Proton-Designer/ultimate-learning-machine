import { useLocalSearchParams, useRouter } from "expo-router";
import { useState } from "react";
import { Linking, View } from "react-native";

import { FinalTest } from "@/components/library/final-test";
import { Goal } from "@/components/library/goal";
import { Lesson } from "@/components/library/lesson";
import { Back, Cover, Failed, Fold, Row, SignedIn, StrengthBar, useLoad } from "@/components/library/parts";
import { ReadWithClaude } from "@/components/library/read-with-claude";
import { TryThis } from "@/components/try-this";
import { Button, Card, Loading, Screen, T } from "@/components/ui";
import { loadBookDetail, loadBookExtras, orderLessons, type LessonOrder } from "@/data/book";
import { supabase } from "@/lib/supabase";
import { looksUnclaimed, processingLabel } from "@/lib/self-mastery/ingestion-stage";
import { space } from "@/lib/theme";

async function read(userId: string, bookId: string) {
  const book = await loadBookDetail(supabase, userId, bookId);
  if (!book) return null;
  const extras = book.status === "ready" && book.lessons.length > 0 ? await loadBookExtras(supabase, userId, bookId, book.lessons.map((l) => l.id)) : null;
  return { book, extras, now: new Date() };
}

function processing(book: { stage: Parameters<typeof processingLabel>[0]; progressPct: number; createdAt: string; looksStalled: boolean }, now: Date) {
  if (looksUnclaimed(book.stage, new Date(book.createdAt), now))
    return { title: "Processing hasn't started yet", body: "This usually means the processing service isn't running right now. No need to re-upload — it'll pick up automatically once it's back." };
  if (book.looksStalled)
    return { title: "This seems to have stalled", body: "This hasn't moved in a few minutes, longer than a normal step takes. No need to re-upload — it usually catches back up on its own." };
  return { title: processingLabel(book.stage, book.progressPct), body: "This can take a while — a full book is a lot to read. Feel free to leave and come back." };
}

function Book({ userId, bookId, lessonId }: { userId: string; bookId: string; lessonId: string | undefined }) {
  const router = useRouter();
  const [state, reload] = useLoad(() => read(userId, bookId), `${userId}:${bookId}`);
  const [order, setOrder] = useState<LessonOrder>("usual");

  if (state.status !== "ok")
    return (
      <Screen edges={["top", "bottom"]}>
        <Back title="Library" />
        {state.status === "loading" ? <Loading /> : <Failed words="This book couldn't be loaded just now." onRetry={reload} />}
      </Screen>
    );
  if (!state.data)
    return (
      <Screen edges={["top", "bottom"]}>
        <Back title="Library" />
        <T tone="muted">This book isn&apos;t available.</T>
      </Screen>
    );

  const { book, extras, now } = state.data;
  const ordered = extras ? orderLessons(book.lessons, extras, order) : null;
  const titles = new Map(book.lessons.map((l) => [l.id, l.title]));
  const byRank = extras && extras.ranking !== "failed" ? extras.ranking.byLesson : null;
  const needs = extras && extras.foundations !== "failed" ? extras.foundations.needs : null;
  const wait = book.status !== "ready" && book.status !== "failed" ? processing(book, now) : null;
  const cards = book.lessons.flatMap((l) => l.cards);
  const lessonRow = (lesson: (typeof book.lessons)[number], startOpen: boolean) => (
    <Lesson
      key={lesson.id}
      lesson={lesson}
      startOpen={startOpen}
      own={!extras || extras.own === "failed" ? "failed" : extras.own ? { example: extras.own.examples.get(lesson.id) ?? null, hasProfile: extras.own.hasProfile } : null}
      ranking={byRank ? (byRank.get(lesson.id) ?? "unranked") : null}
      buildsOn={needs?.get(lesson.id)?.map((id) => titles.get(id) ?? "") ?? []}
      tryThis={extras ? <TryThis lessonId={lesson.id} lessonTitle={lesson.title} actionTemplate={lesson.actionTemplate} existing={extras.trying === "failed" ? "failed" : (extras.trying[lesson.id] ?? null)} onSaved={reload} /> : null}
    />
  );
  // asked for one lesson (from a recall's ideas): that lesson alone, open
  const asked = lessonId ? book.lessons.find((l) => l.id === lessonId) : undefined;
  if (asked)
    return (
      <Screen edges={["top", "bottom"]}>
        <Back title="Back" />
        <T tone="muted">{book.title}</T>
        {lessonRow(asked, true)}
        <Button title="All lessons of this book" variant="outline" onPress={() => router.replace(`/book/${book.id}`)} />
      </Screen>
    );

  return (
    <Screen edges={["top", "bottom"]}>
      <Back title="Library" />
      <View style={{ flexDirection: "row", gap: space(3) }}>
        <Cover title={book.title} />
        <View style={{ flex: 1, gap: space(1) }}>
          <T tone="heading">{book.title}</T>
          {book.author ? <T tone="muted">{book.author}</T> : null}
        </View>
      </View>
      {book.sourceUrl ? <Button title="Open original" variant="ghost" onPress={() => void Linking.openURL(book.sourceUrl!).catch(() => {})} /> : null}
      {book.canRead ? (
        <Button
          title={book.readProgress ? (book.readProgress.pct ? `Continue · ${book.readProgress.pct}%` : "Continue") : "Read"}
          variant="outline"
          onPress={() => router.push(`/read/${book.id}`)}
        />
      ) : null}
      <ReadWithClaude title={book.title} author={book.author} />

      {book.status === "failed" ? (
        <Card>
          <T tone="heading">Couldn&apos;t process this book</T>
          <T tone="muted">{book.errorMessage ?? "Something went wrong. Please try uploading again."}</T>
          <T tone="small">You can try it again in the web app.</T>
        </Card>
      ) : null}
      {wait ? (
        <Card>
          <T tone="heading">{wait.title}</T>
          <T tone="muted">{wait.body}</T>
          <Button title="Refresh" variant="outline" onPress={reload} />
        </Card>
      ) : null}
      {book.status === "ready" && book.lessons.length === 0 ? <T tone="muted">{book.ingestionMode === "reader" ? "This book is for reading: it has no lesson cards." : "No lessons found for this book yet."}</T> : null}

      {extras && ordered ? (
        <>
          <StrengthBar value={book.memoryStrength} label="Overall memory strength" reviewed={cards.filter((c) => c.state !== "new").length} total={cards.length} />
          <FinalTest test={extras.finalTest} />
          <Row title="Write what you remember" line="From memory first, then compare with this book's ideas." onPress={() => router.push(`/book/${book.id}/recall`)} />
          {extras.goal === "failed" ? <T tone="muted">The goals couldn&apos;t be loaded just now.</T> : null}
          {extras.goal && extras.goal !== "failed" ? <Goal userId={userId} bookId={book.id} goal={extras.goal.goal} /> : null}
          <Fold
            title="Tools for this book"
            line={ordered.shown === "foundations" ? "The lessons are shown foundations first." : ordered.shown === "core_first" ? "The lessons are shown core ideas first." : "Core ideas and foundations."}
            startOpen={extras.ranking === "failed" || extras.foundations === "failed"}>
            {extras.ranking === "failed" ? <T tone="muted">This book&apos;s ranking couldn&apos;t be loaded just now. The ideas are in list order.</T> : null}
            {extras.foundations === "failed" ? <T tone="muted">What builds on what couldn&apos;t be loaded just now.</T> : null}
            {byRank && byRank.size > 0 ? <Button title={order === "list" ? "Show core ideas first" : "Show list order"} variant="outline" onPress={() => setOrder(order === "list" ? "usual" : "list")} /> : null}
            {needs && needs.size > 0 ? <Button title={order === "foundations" ? "Back to the usual order" : "Show foundations first"} variant="outline" onPress={() => setOrder(order === "foundations" ? "usual" : "foundations")} /> : null}
            <T tone="small">Ranking ideas, finding what builds on what and writing scenario questions are in the web app for now.</T>
          </Fold>
          {ordered.lessons.map((lesson, place) => lessonRow(lesson, place === 0))}
        </>
      ) : null}
    </Screen>
  );
}

export default function BookScreen() {
  const { id, lesson } = useLocalSearchParams<{ id: string; lesson?: string }>();
  return <SignedIn>{(userId) => <Book key={lesson ?? ""} userId={userId} bookId={id} lessonId={lesson} />}</SignedIn>;
}
