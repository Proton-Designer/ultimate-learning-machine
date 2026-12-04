// "Write what you remember": the web's words (components/self-mastery/recall-view, recall-writer, recall-compare).
import AsyncStorage from "@react-native-async-storage/async-storage";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useEffect, useState } from "react";
import { View } from "react-native";

import { Back, Failed, Fold, Row, SignedIn, useLoad } from "@/components/library/parts";
import { Button, Card, Field, Loading, Screen, T } from "@/components/ui";
import { acceptSuggestion, AI_MAX_IDEAS, countMarks, finishRecall, loadRecall, loadRecallBook, markIdea, MARKS, MAX_WRITTEN_CHARS, newRecallId, type Idea, type Mark, type Recall, type RecallBook } from "@/data/recall";
import { suggestMarks } from "@/data/server";
import { supabase } from "@/lib/supabase";
import { summary } from "@/components/self-mastery/recall-summary";
import { PAST_SHOWN } from "@/lib/self-mastery/recall/store";
import { space } from "@/lib/theme";

const FAILED_WORDS = "Your recalls for this book couldn't be loaded just now.";
const NOT_REVIEW_WORDS = "This is not a review: it changes no card and no review date.";
const KEPT_WORDS = "What you type is kept on this device until you press Done.";
const NOT_KEPT_WORDS = "This phone isn't keeping what you type: don't leave this screen before you press Done.";
const HIDDEN_WORDS = "The book's ideas stay hidden until you press Done.";
const UNKNOWN_WORDS = "We couldn't tell whether it was saved. Your text is still here; pressing Done again saves it once.";
const OUTCOME_WORDS = {
  kept: "This one was already saved and marked, so its text wasn't changed. Press Done again to save what is in the box as a new recall.",
  not_set_up: "Free recall isn't set up on this server yet. Your text is still here.",
  no_book: "This book isn't available any more. Your text is still here.",
  no_ideas: "This book has no ideas to compare with now. Your text is still here.",
  empty: "There is nothing to save yet.",
  too_long: "That is more than one recall holds, so it wasn't saved. Your text is still here; shorten it and press Done.",
  failed: UNKNOWN_WORDS,
} as const;
const MARK_WORDS: Record<Mark, string> = { remembered: "Remembered", partly: "Partly", missed: "Missed" };
const MARK_FAILED = "We couldn't tell whether that mark was saved. Press it again, or come back to this screen to see.";
const AI_WORDS = "Sends what you wrote and this recall's ideas to your own AI. Its answer is only a suggestion until you accept it; suggestions are lost if you leave this screen.";
const keptOwnWords = (n: number) => (n === 1 ? "1 idea had been given another mark since this screen was opened. That mark was kept." : `${n} ideas had been given other marks since this screen was opened. Those marks were kept.`);
const GROUPS: { key: Mark | null; title: string }[] = [
  { key: null, title: "Not marked yet" },
  { key: "remembered", title: "Remembered" },
  { key: "partly", title: "Partly" },
  { key: "missed", title: "Missed" },
];

const when = (iso: string) => new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" }).format(new Date(iso));
const draftKey = (userId: string, bookId: string) => `ulm.recall-draft.v1:${userId}:${bookId}`;

interface Draft {
  id: string;
  text: string;
}

/** The box. Its text and the id it will be saved under stay on this phone until it is saved, so leaving loses nothing and Done saves it once. */
function Writer({ userId, bookId, onSaved }: { userId: string; bookId: string; onSaved: (recallId: string) => void }) {
  const key = draftKey(userId, bookId);
  // null until the phone has been looked at: typing before that could write over a kept text
  const [draft, setDraft] = useState<Draft | null>(null);
  const [kept, setKept] = useState(true);
  const [busy, setBusy] = useState(false);
  const [words, setWords] = useState<string | null>(null);

  useEffect(() => {
    let here = true;
    AsyncStorage.getItem(key)
      .then((raw) => {
        const found = JSON.parse(raw ?? "null") as Partial<Draft> | null;
        return found && typeof found.id === "string" && typeof found.text === "string" ? { id: found.id, text: found.text } : null;
      })
      .catch(() => null)
      .then((found) => here && setDraft(found ?? { id: newRecallId(), text: "" }));
    return () => {
      here = false;
    };
  }, [key]);

  const keep = (next: Draft) => {
    (next.text ? AsyncStorage.setItem(key, JSON.stringify(next)) : AsyncStorage.removeItem(key)).then(
      () => setKept(true),
      () => setKept(false),
    );
  };
  // the box takes a paste whole (never cut behind the person's back); Done waits
  const over = (draft?.text.length ?? 0) - MAX_WRITTEN_CHARS;

  async function done() {
    if (!draft) return;
    setBusy(true);
    setWords(null);
    const status = await finishRecall(supabase, bookId, draft.id, draft.text);
    if (status === "saved" || status === "replaced") {
      await AsyncStorage.removeItem(key).catch(() => {});
      setDraft({ id: newRecallId(), text: "" });
      setBusy(false);
      onSaved(draft.id);
      return;
    }
    setBusy(false);
    if (status === "kept") {
      const fresh = { id: newRecallId(), text: draft.text };
      setDraft(fresh);
      keep(fresh);
    }
    setWords(OUTCOME_WORDS[status]);
  }

  return (
    <View style={{ gap: space(2) }}>
      <Field
        label="Everything you remember from this book"
        multiline
        scrollEnabled={false}
        value={draft?.text ?? ""}
        editable={draft !== null && !busy}
        onChangeText={(text) => {
          if (!draft) return;
          const next = { id: draft.id, text };
          setDraft(next);
          setWords(null);
          keep(next);
        }}
      />
      <T tone="small">
        {kept ? KEPT_WORDS : NOT_KEPT_WORDS} {HIDDEN_WORDS}
      </T>
      {over > -1000 ? (
        <T tone={over > 0 ? "error" : "small"}>{over > 0 ? `${over} characters more than one recall holds (${MAX_WRITTEN_CHARS}). Shorten it before Done; nothing is cut off by itself.` : `${-over} characters left.`}</T>
      ) : null}
      <Button title="Done: show the ideas" busy={busy} disabled={over > 0 || !draft?.text.trim()} onPress={() => void done()} />
      {words ? <T accessibilityLiveRegion="polite">{words}</T> : null}
    </View>
  );
}

/** One saved recall beside the book's ideas. The person marks each; a mark shows only once it is saved. */
function Compare({ userId, recall }: { userId: string; recall: Recall }) {
  const router = useRouter();
  const [marks, setMarks] = useState<Record<string, Mark | null>>(() => Object.fromEntries(recall.ideas.map((i) => [i.lessonId, i.mark])));
  const [saving, setSaving] = useState<ReadonlySet<string>>(new Set());
  const [failed, setFailed] = useState<string | null>(null);

  const [suggestions, setSuggestions] = useState<Record<string, Mark>>({});
  const [asking, setAsking] = useState(false);
  // while suggestions are accepted one by one no other mark can be pressed: the loop must not write over the person's own choice
  const [accepting, setAccepting] = useState(false);
  const [aiWords, setAiWords] = useState<string | null>(null);
  const [keptOwn, setKeptOwn] = useState(0);

  /** One write; the screen shows the idea's mark only once it is saved. */
  async function write(lessonId: string, run: () => Promise<{ now: Mark | null } | null>) {
    setSaving((s) => new Set(s).add(lessonId));
    setFailed(null);
    const done = await run();
    setSaving((s) => new Set([...s].filter((x) => x !== lessonId)));
    if (!done) {
      setFailed(lessonId);
      return null;
    }
    setMarks((m) => ({ ...m, [lessonId]: done.now }));
    setSuggestions((s) => Object.fromEntries(Object.entries(s).filter(([id]) => id !== lessonId)));
    return done;
  }
  const save = (lessonId: string, mark: Mark | null) => write(lessonId, async () => ((await markIdea(supabase, userId, recall.id, lessonId, mark)) ? { now: mark } : null));
  async function accept(lessonId: string, suggested: Mark) {
    const done = await write(lessonId, async () => {
      const now = await acceptSuggestion(supabase, userId, recall.id, lessonId, suggested);
      return now ? { now } : null;
    });
    if (done && done.now !== suggested) setKeptOwn((n) => n + 1);
    return done !== null;
  }
  const open = recall.ideas.filter((i) => (marks[i.lessonId] ?? null) === null && suggestions[i.lessonId]);
  async function acceptAll() {
    setAccepting(true);
    for (const i of open) if (!(await accept(i.lessonId, suggestions[i.lessonId]!))) break;
    setAccepting(false);
  }
  async function ask() {
    setAsking(true);
    setAiWords(null);
    const out = await suggestMarks(recall.bookId, recall.id);
    setAsking(false);
    if (!out.ok) return setAiWords(out.message);
    setSuggestions(out.suggestions);
    setAiWords(`Your AI suggested a group for ${Object.keys(out.suggestions).length} of ${out.asked} ideas. Nothing is marked until you accept.`);
  }

  const idea = (i: Idea) => {
    const mark = marks[i.lessonId] ?? null;
    const suggested = suggestions[i.lessonId];
    const busy = accepting || saving.has(i.lessonId);
    return (
      <Card key={i.lessonId} style={{ gap: space(3) }}>
        <View style={{ gap: space(1) }}>
          <T tone="heading">{i.title}</T>
          {i.claim ? <T tone="muted">{i.claim}</T> : null}
        </View>
        {/* side by side where the phone is wide enough, wrapping where it isn't */}
        <View accessibilityLabel={`Your mark for ${i.title}`} style={{ flexDirection: "row", flexWrap: "wrap", gap: space(2) }}>
          {MARKS.map((m) => (
            <View key={m} style={{ flexGrow: 1 }}>
              <Button title={MARK_WORDS[m]} variant={mark === m ? "primary" : "outline"} accessibilityState={{ selected: mark === m, disabled: busy }} disabled={busy} onPress={() => void save(i.lessonId, mark === m ? null : m)} />
            </View>
          ))}
        </View>
        {suggested && suggested !== mark ? (
          <View style={{ gap: space(2) }}>
            <T>AI suggests: {MARK_WORDS[suggested]}</T>
            <Button title="Accept" variant="outline" accessibilityLabel={`Accept ${MARK_WORDS[suggested]} for ${i.title}`} disabled={busy} onPress={() => void accept(i.lessonId, suggested)} />
          </View>
        ) : null}
        {failed === i.lessonId ? (
          <T tone="error" accessibilityRole="alert">
            {MARK_FAILED}
          </T>
        ) : null}
        <Button title="Open the lesson" variant="ghost" accessibilityLabel={`Open the lesson: ${i.title}`} onPress={() => router.push(`/book/${recall.bookId}?lesson=${i.lessonId}`)} />
        {mark === "missed" ? <Button title="Go to review" variant="ghost" onPress={() => router.push("/review")} /> : null}
      </Card>
    );
  };

  return (
    <View style={{ gap: space(4) }}>
      <Fold title="What you wrote">
        <T selectable>{recall.written}</T>
      </Fold>
      <T tone="label" accessibilityLiveRegion="polite">
        {summary(countMarks(recall.ideas.map((i) => marks[i.lessonId] ?? null)))}
      </T>
      <T tone="muted">Read each idea and say how much of it you wrote. You are the judge; press a mark again to take it off.</T>
      <Card style={{ gap: space(3) }}>
        <Button title={asking ? "Asking your AI…" : "Let AI suggest the groups (1 request)"} variant="outline" disabled={asking || accepting} onPress={() => void ask()} />
        <T tone="small">
          {AI_WORDS}
          {recall.ideas.length > AI_MAX_IDEAS ? ` It looks at the first ${AI_MAX_IDEAS} of the ${recall.ideas.length} ideas.` : ""}
        </T>
        {open.length > 0 ? <Button title={`Accept ${open.length} for ideas not marked yet`} disabled={accepting || saving.size > 0} onPress={() => void acceptAll()} /> : null}
        {aiWords ? <T accessibilityLiveRegion="polite">{aiWords}</T> : null}
      </Card>
      {keptOwn > 0 ? <T accessibilityLiveRegion="polite">{keptOwnWords(keptOwn)}</T> : null}
      {GROUPS.map((g) => {
        const own = recall.ideas.filter((i) => (marks[i.lessonId] ?? null) === g.key);
        if (g.key === null && own.length === 0) return null;
        return (
          <View key={g.title} style={{ gap: space(3) }}>
            <T tone="heading" accessibilityRole="header">
              {g.title} ({own.length})
            </T>
            {own.length === 0 ? <T tone="muted">None.</T> : own.map(idea)}
          </View>
        );
      })}
    </View>
  );
}

/** null: no such book, or no such recall. */
async function read(userId: string, bookId: string, recallId: string | undefined): Promise<{ book: RecallBook; recall: Recall | null } | null> {
  const book = await loadRecallBook(supabase, userId, bookId);
  if (!book) return null;
  if (!book.available || !recallId) return { book, recall: null };
  const recall = await loadRecall(supabase, userId, bookId, recallId);
  return recall ? { book, recall } : null;
}

function RecallPage({ userId, bookId, recallId }: { userId: string; bookId: string; recallId: string | undefined }) {
  const router = useRouter();
  const [state, reload] = useLoad(() => read(userId, bookId, recallId), `${userId}:${bookId}:${recallId ?? ""}`);
  const frame = (children: React.ReactNode) => (
    <Screen edges={["top", "bottom"]}>
      <Back title="Back to the book" />
      <View style={{ gap: space(1) }}>
        <T tone="title">Write what you remember</T>
        <T tone="muted">From memory first, then compare with the book&apos;s ideas.</T>
      </View>
      {children}
    </Screen>
  );
  if (state.status === "loading") return frame(<Loading />);
  if (state.status === "failed") return frame(<Failed words={FAILED_WORDS} onRetry={reload} />);
  if (!state.data) return frame(<T tone="muted">This isn&apos;t available.</T>);
  const { book, recall } = state.data;
  return frame(
    <>
      <T tone="label">{book.bookTitle}</T>
      {!book.available ? (
        <T tone="muted">Free recall isn&apos;t set up on this server yet.</T>
      ) : (
        <>
          <T tone="small">{NOT_REVIEW_WORDS}</T>
          {recall ? (
            <>
              <Compare key={recall.id} userId={userId} recall={recall} />
              <Button title="Write a new one" variant="outline" onPress={() => router.replace(`/book/${bookId}/recall`)} />
            </>
          ) : book.ideas === 0 ? (
            <T tone="muted">This book has no ideas to compare with yet.</T>
          ) : (
            <Writer userId={userId} bookId={bookId} onSaved={(id) => router.replace(`/book/${bookId}/recall?r=${id}`)} />
          )}
          <View style={{ gap: space(3) }}>
            <T tone="heading" accessibilityRole="header">
              Saved recalls
            </T>
            {book.past.length === 0 ? <T tone="muted">None saved for this book yet.</T> : null}
            {book.past.map((r) => (
              <Row key={r.id} title={when(r.madeAt)} line={summary(r.counts)} onPress={() => router.replace(`/book/${bookId}/recall?r=${r.id}`)} />
            ))}
            {book.past.length === PAST_SHOWN ? <T tone="small">The newest {PAST_SHOWN} are listed.</T> : null}
          </View>
        </>
      )}
    </>,
  );
}

export default function RecallScreen() {
  const { id, r } = useLocalSearchParams<{ id: string; r?: string }>();
  return <SignedIn>{(userId) => <RecallPage userId={userId} bookId={id} recallId={r} />}</SignedIn>;
}
