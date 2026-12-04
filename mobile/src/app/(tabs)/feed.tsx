// The web's feed on the phone: one card per screen, swiped upwards; a card longer than the screen is scrolled through by the feed itself.
import { router, useFocusEffect } from "expo-router";
import { useCallback, useEffect, useRef, useState } from "react";
import { Pressable, ScrollView, StyleSheet, TextInput, View, type LayoutChangeEvent, type NativeScrollEvent, type NativeSyntheticEvent, type ScrollViewInstance } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { Choice, Confidence } from "@/components/confidence";
import { Button, Card, Loading, T } from "@/components/ui";
import { feedChoices, gradeCard, loadFeed, noteSeen, revealCardAnswer, startFeedSession, type Feed, type FeedItem } from "@/data/feed";
import type { Confidence as Sure, Rating } from "@/data/review";
import { save } from "@/data/save";
import { AUTO_LABEL, cardAt, CHOICES_FAILED, comesBack, FEED_EMPTY, FEED_EMPTY_TITLE, FEED_NOT_SAVED, FEED_PLACEHOLDER, FEED_RATINGS, FEED_REVEAL_FAILED, FEED_REVEAL_TIMEOUT, FEED_REVEAL_UNREACHABLE, FEED_SAVED, FEED_UNSURE, feedStops, FOUNDATIONS_FAILED, NO_CHOICES, NOTHING_SAVED_SIGNED_OUT, RANKINGS_FAILED, SAY_FIRST, THINK_FIRST } from "@/data/words";
import { ANSWER_BOX_MAX } from "@/lib/client/speech";
import { AI_EXAMPLE_NOTE } from "@/lib/self-mastery/example-note";
import { sameAnswer } from "@/lib/self-mastery/feed/choices";
import { countWords, readingTime } from "@/lib/self-mastery/reading-time";
import { colors, radius, space, TOUCH } from "@/lib/theme";
import { useAutoAdvance } from "@/lib/use-auto-advance";

type Lesson = Extract<FeedItem, { kind: "lesson" }>;
type Quiz = Extract<FeedItem, { kind: "quiz" }>;
const MAX_ELAPSED_MS = 10 * 60 * 1000;

export default function FeedTab() {
  const [feed, setFeed] = useState<Feed | "loading" | "failed">("loading");
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let alive = true;
    loadFeed().then(
      (next) => alive && setFeed(next),
      () => alive && setFeed("failed"),
    );
    return () => {
      alive = false;
    };
  }, [attempt]);
  const load = () => {
    setFeed("loading");
    setAttempt((n) => n + 1);
  };

  return (
    <SafeAreaView style={s.safe} edges={["top"]}>
      {feed === "loading" ? <Loading /> : null}
      {feed === "failed" ? (
        <View style={s.empty}>
          <T tone="error" accessibilityRole="alert">The feed couldn&apos;t be loaded just now.</T>
          <Button title="Try again" variant="outline" onPress={load} />
        </View>
      ) : null}
      {typeof feed === "object" && feed.items.length === 0 ? (
        <View style={s.empty}>
          <T tone="title">Feed</T>
          <T tone="heading">{FEED_EMPTY_TITLE}</T>
          <T tone="muted" style={{ textAlign: "center" }}>{FEED_EMPTY}</T>
          <Button title="Go to your library" variant="outline" onPress={() => router.push("/library")} />
          <Button title="Look again" variant="ghost" onPress={load} />
        </View>
      ) : null}
      {typeof feed === "object" && feed.items.length > 0 ? <Cards feed={feed} /> : null}
    </SafeAreaView>
  );
}

function Cards({ feed }: { feed: Feed }) {
  const { items } = feed;
  const scroller = useRef<ScrollViewInstance>(null);
  const [screen, setScreen] = useState(0);
  const [heights, setHeights] = useState<number[]>(() => items.map(() => 0));
  const [index, setIndex] = useState(0);
  // a card not measured yet counts as one screen
  const tall = heights.map((h) => h || screen);
  const topOf = (i: number) => tall.slice(0, i).reduce((a, b) => a + b, 0);

  // the idea that was on screen is noted once the person moves on from it
  const shown = useRef(0);
  const noted = useRef(new Set<string>());
  useEffect(() => {
    const left = items[shown.current];
    if (shown.current === index) return;
    shown.current = index;
    if (left?.kind !== "lesson" || noted.current.has(left.id)) return;
    noted.current.add(left.id);
    void noteSeen(left.id);
  }, [index, items]);

  const session = useRef<Promise<string> | null>(null);
  const getSessionId = useCallback(() => {
    session.current ??= startFeedSession().then(
      (r) => r.sessionId,
      (e) => {
        session.current = null; // a failure may be tried again
        throw e;
      },
    );
    return session.current;
  }, []);

  /** The card a button or the voice is scrolling to: the first frames of that scroll are still nearest the card being left. A hand on the feed ends it. */
  const heading = useRef<number | null>(null);
  const at = useRef(0);
  const goTo = (next: number) => {
    const clamped = Math.max(0, Math.min(items.length - 1, next));
    const top = topOf(clamped);
    heading.current = Math.abs(at.current - top) < 1 ? null : clamped; // already there: nothing will scroll
    scroller.current?.scrollTo({ y: top, animated: true });
    setIndex(clamped);
  };
  const follow = (e: NativeSyntheticEvent<NativeScrollEvent>) => {
    at.current = e.nativeEvent.contentOffset.y;
    const here = cardAt(tall, at.current + screen / 2);
    if (heading.current !== null && here !== heading.current) return;
    heading.current = null;
    setIndex(here);
  };

  const auto = useAutoAdvance(items, index, goTo);
  /** A touch or a swipe pauses auto-advance; the switch itself is outside the cards. */
  const takeOver = () => {
    heading.current = null;
    auto.takeOver();
  };
  // another screen (a tab, a session) over the feed: it stops talking
  const pause = auto.takeOver;
  useFocusEffect(useCallback(() => () => pause(), [pause]));
  const measure = (i: number) => (e: LayoutChangeEvent) => {
    const h = Math.round(e.nativeEvent.layout.height);
    setHeights((all) => (all[i] === h ? all : all.map((x, k) => (k === i ? h : x))));
  };

  return (
    <View style={{ flex: 1 }}>
      {feed.rankingsFailed ? <T tone="small" style={s.warn}>{RANKINGS_FAILED}</T> : null}
      {feed.foundationsFailed ? <T tone="small" style={s.warn}>{FOUNDATIONS_FAILED}</T> : null}
      <ScrollView
        ref={scroller}
        style={{ flex: 1 }}
        onLayout={(e) => setScreen(Math.round(e.nativeEvent.layout.height))}
        snapToOffsets={screen ? feedStops(tall, screen) : undefined}
        decelerationRate="fast"
        keyboardShouldPersistTaps="handled"
        onTouchStart={takeOver}
        onScrollBeginDrag={takeOver}
        scrollEventThrottle={64}
        onScroll={follow}
        onMomentumScrollEnd={follow}>
        {screen
          ? items.map((item, i) => (
              <View key={item.kind === "lesson" ? `l-${item.id}` : `q-${item.cardId}`} onLayout={measure(i)} style={[s.slide, { minHeight: screen }]} accessibilityLabel={`${item.kind === "quiz" ? "Question" : "Idea"} ${i + 1} of ${items.length}`}>
                {item.kind === "lesson" ? (
                  <LessonCard lesson={item} />
                ) : (
                  <QuizCard quiz={item} otherCards={items.flatMap((o) => (o.kind === "quiz" && o.cardId !== item.cardId ? [o.cardId] : []))} getSessionId={getSessionId} onNext={i + 1 < items.length ? () => goTo(i + 1) : null} />
                )}
              </View>
            ))
          : null}
      </ScrollView>
      {auto.words ? (
        <T tone="small" accessibilityLiveRegion="polite" style={s.autoWords}>
          {auto.words}
        </T>
      ) : null}
      <View style={s.bar}>
        <Step words="▲" label="Previous card" disabled={index <= 0} onPress={() => { takeOver(); goTo(index - 1); }} />
        <T tone="small" accessibilityLiveRegion="polite" style={{ minWidth: 56, textAlign: "center" }}>{`${Math.min(index + 1, items.length)} / ${items.length}`}</T>
        <Step words="▼" label="Next card" disabled={index >= items.length - 1} onPress={() => { takeOver(); goTo(index + 1); }} />
        <Pressable accessibilityRole="switch" accessibilityLabel={AUTO_LABEL} accessibilityState={{ checked: auto.on }} aria-checked={auto.on} onPress={auto.toggle} style={[s.auto, auto.on && s.autoOn]}>
          <T tone="label" style={auto.on ? { color: colors.primaryForeground } : undefined}>
            {AUTO_LABEL}
          </T>
        </Pressable>
      </View>
    </View>
  );
}

function Step({ words, label, disabled, onPress }: { words: string; label: string; disabled: boolean; onPress: () => void }) {
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={label} disabled={disabled} onPress={onPress} style={[s.step, disabled && { opacity: 0.4 }]}>
      <T>{words}</T>
    </Pressable>
  );
}

function Part({ title, words }: { title: string; words?: string | null }) {
  if (!words) return null;
  return (
    <View style={{ gap: space(1) }}>
      <T tone="small" style={s.cap}>{title.toUpperCase()}</T>
      <T>{words}</T>
    </View>
  );
}

function LessonCard({ lesson }: { lesson: Lesson }) {
  return (
    <Card style={s.card}>
      <T tone="small" style={s.cap} numberOfLines={2}>{lesson.bookTitle.toUpperCase()}</T>
      <T tone="heading" style={{ fontSize: 22, lineHeight: 29 }}>{lesson.title}</T>
      <T tone="small">{readingTime(countWords([lesson.title, lesson.idea, lesson.why, lesson.action, lesson.quote, lesson.example]))}</T>
      <Part title="The idea" words={lesson.idea} />
      <Part title="Why it works" words={lesson.why} />
      <Part title="What to do" words={lesson.action} />
      <Part title="From the book" words={lesson.quote ? `“${lesson.quote}”` : null} />
      <Part title="Example" words={lesson.example} />
      {lesson.example ? <T tone="small">{AI_EXAMPLE_NOTE}</T> : null}
      {lesson.shortened && lesson.bookId ? <Button title="Shortened for the feed. Read the whole idea" variant="ghost" onPress={() => router.push(`/library/${lesson.bookId}` as never)} /> : null}
    </Card>
  );
}

type Phase = "asking" | "revealing" | "revealed" | "saving" | "saved" | "unsure";

function QuizCard({ quiz, otherCards, getSessionId, onNext }: { quiz: Quiz; otherCards: string[]; getSessionId: () => Promise<string>; onNext: (() => void) | null }) {
  const [phase, setPhase] = useState<Phase>("asking");
  const [answer, setAnswer] = useState("");
  const [sure, setSure] = useState<Sure | null>(null);
  const [mine, setMine] = useState("");
  const [message, setMessage] = useState<string | null>(null);
  const [days, setDays] = useState<number | null>(null);
  const [choices, setChoices] = useState<string[] | "none" | null>(null);
  const [loadingChoices, setLoadingChoices] = useState(false);
  const [tapped, setTapped] = useState<string | null>(null);
  const shownAt = useRef(0);
  useEffect(() => {
    shownAt.current = Date.now();
  }, []);

  async function askChoices() {
    setMessage(null);
    setLoadingChoices(true);
    const out = await save(() => feedChoices(quiz.cardId, otherCards), { failedMessage: CHOICES_FAILED, messages: { timeout: CHOICES_FAILED, unreachable: CHOICES_FAILED, signedOut: NOTHING_SAVED_SIGNED_OUT } });
    setLoadingChoices(false);
    if (out.ok) setChoices(out.value ?? "none");
    else setMessage(out.message);
  }

  async function showAnswer(choice: string | null = null) {
    setTapped(choice);
    setMessage(null);
    setPhase("revealing");
    const out = await save(() => revealCardAnswer(quiz.cardId), { failedMessage: FEED_REVEAL_FAILED, messages: { timeout: FEED_REVEAL_TIMEOUT, unreachable: FEED_REVEAL_UNREACHABLE, signedOut: NOTHING_SAVED_SIGNED_OUT } });
    if (!out.ok) {
      setTapped(null);
      setPhase("asking");
      return setMessage(out.message);
    }
    setAnswer(out.value);
    setPhase("revealed");
  }

  async function rate(rating: Rating) {
    setMessage(null);
    setPhase("saving");
    // until the grade is SENT nothing can have been saved; once sent, a failure may have come after the server saved it, so no second try is offered
    let sent = false;
    let abandoned = false;
    const out = await save(
      async () => {
        const sessionId = await getSessionId();
        if (abandoned) throw new Error("this try was given up before the grade was sent");
        sent = true;
        return gradeCard({ cardId: quiz.cardId, sessionId, rating, elapsedMs: Math.min(MAX_ELAPSED_MS, Date.now() - shownAt.current), answeredText: mine, confidence: sure });
      },
      {
        onLate: (late) => {
          if (!late.ok) return;
          setDays(late.value.scheduledDays);
          setMessage(null);
          setPhase("saved");
        },
      },
    );
    if (out.ok) {
      setDays(out.value.scheduledDays);
      return setPhase("saved");
    }
    abandoned = true;
    if (sent) {
      setPhase("unsure");
      setMessage(out.failure === "signed_out" ? `You were signed out. ${FEED_UNSURE}` : FEED_UNSURE);
    } else {
      setPhase("revealed");
      setMessage(out.failure === "signed_out" ? "You were signed out, so your answer wasn't saved." : out.failure === "unreachable" ? "ULM can't be reached right now. Nothing was sent. Try again in a moment." : FEED_NOT_SAVED);
    }
  }

  const asking = phase === "asking" || phase === "revealing";
  return (
    <Card style={s.card}>
      <T tone="small" style={s.cap}>QUESTION</T>
      <T tone="heading" style={{ fontSize: 20, lineHeight: 27 }}>{quiz.prompt}</T>
      {asking ? (
        <>
          {/* once choices are offered, an empty box makes room for them (words already typed stay) */}
          {Array.isArray(choices) && !mine ? null : (
            <>
              <T tone="muted">{THINK_FIRST}</T>
              <TextInput accessibilityLabel="Your answer (optional)" value={mine} onChangeText={setMine} editable={phase === "asking"} multiline maxLength={ANSWER_BOX_MAX} placeholder={FEED_PLACEHOLDER} placeholderTextColor={colors.mutedForeground} style={s.input} />
            </>
          )}
          <Confidence value={sure} onChange={setSure} disabled={phase !== "asking"} />
          {sure === null ? <T tone="small" style={{ textAlign: "center" }}>{SAY_FIRST}</T> : null}
          {Array.isArray(choices) ? (
            choices.map((c) => (
              <Pressable key={c} accessibilityRole="button" disabled={phase !== "asking" || sure === null} onPress={() => void showAnswer(c)} style={[s.choice, (phase !== "asking" || sure === null) && { opacity: 0.5 }]}>
                <T>{c}</T>
              </Pressable>
            ))
          ) : choices === "none" ? (
            <T tone="muted">{NO_CHOICES}</T>
          ) : (
            <Button title={loadingChoices ? "Loading…" : "Give me choices"} variant="outline" disabled={phase !== "asking" || loadingChoices} onPress={() => void askChoices()} />
          )}
          <Button title={phase === "revealing" ? "Loading…" : "Show answer"} disabled={phase !== "asking" || loadingChoices || sure === null} onPress={() => void showAnswer()} />
        </>
      ) : null}
      {phase === "revealed" || phase === "saving" ? (
        <>
          <Part title="You wrote" words={mine.trim() || null} />
          {tapped !== null ? (
            <View>
              <T>{sameAnswer(tapped, answer) ? "Right." : "Not this one."}</T>
              {sameAnswer(tapped, answer) ? null : <T tone="muted">{`You chose: ${tapped}`}</T>}
            </View>
          ) : null}
          <Part title="Answer" words={answer} />
          <T tone="muted">How did you do?</T>
          <View style={{ flexDirection: "row", gap: space(2) }}>
            {FEED_RATINGS.map((r) => (
              <Choice key={r.value} words={r.label} hint={r.hint} on={r.value === 3} disabled={phase === "saving"} onPress={() => void rate(r.value)} />
            ))}
          </View>
        </>
      ) : null}
      {phase === "saved" ? (
        <>
          <T tone="label">{FEED_SAVED}</T>
          {days !== null ? <T tone="muted">{comesBack(days)}</T> : null}
          {onNext ? <Button title="Next card" variant="outline" onPress={onNext} /> : null}
        </>
      ) : null}
      {phase === "unsure" ? <Button title="Open Review" variant="outline" onPress={() => router.push("/review")} /> : null}
      {message ? <T tone="error" accessibilityRole="alert">{message}</T> : null}
    </Card>
  );
}

const s = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.background },
  empty: { flex: 1, alignItems: "center", justifyContent: "center", gap: space(3), padding: space(6) },
  warn: { paddingHorizontal: space(4), paddingTop: space(2) },
  slide: { justifyContent: "center", paddingHorizontal: space(4), paddingVertical: space(2) },
  card: { gap: space(3), padding: space(5) },
  cap: { letterSpacing: 1 },
  input: { minHeight: 88, textAlignVertical: "top", borderWidth: 1, borderColor: colors.border, borderRadius: radius.md, padding: space(3), color: colors.foreground, fontSize: 16 },
  choice: { minHeight: TOUCH, borderWidth: 1, borderColor: colors.border, borderRadius: radius.md, justifyContent: "center", padding: space(3) },
  autoWords: { textAlign: "center", paddingHorizontal: space(4), paddingTop: space(1) },
  auto: { minHeight: TOUCH, paddingHorizontal: space(3), borderRadius: 999, borderWidth: 1, borderColor: colors.border, alignItems: "center", justifyContent: "center" },
  autoOn: { backgroundColor: colors.primary, borderColor: colors.primary },
  bar: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: space(3), paddingVertical: space(1), borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border },
  step: { minWidth: TOUCH, minHeight: TOUCH, alignItems: "center", justifyContent: "center" },
});
