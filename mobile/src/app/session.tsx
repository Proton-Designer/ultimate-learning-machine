// A review session (today's, or a drill on weak spots with ?drill=1): the web's session, screen for screen and word for word.
import { router, Stack, useLocalSearchParams } from "expo-router";
import { useCallback, useEffect, useRef, useState } from "react";
import { AppState, KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, TextInput, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { AnswerFeedbackPanel } from "@/components/answer-feedback";
import { Choice, Confidence } from "@/components/confidence";
import { Button, Card, Loading, T } from "@/components/ui";
import { buildCardSequence, finishSession, flush, grade, loadDrillSession, loadTodaysSession, logSelfExplanation, reveal, rollNextInterstitialGap, type BuiltSession, type Confidence as Sure, type FinishSessionResult, type LessonContext, type Rating, type SessionCard } from "@/data/review";
import { save, SLOW_SAVE_TIMEOUT_MS } from "@/data/save";
import type { AnswerFeedback } from "@/data/server-actions";
import { ANSWER_PLACEHOLDER, DRILL_LOAD_FAILED, GRADE_FAILED, LOAD_FAILED, OWN_WORDS_PLACEHOLDER, OWN_WORDS_PROMPT, RATING_LABEL, REVEAL_FAILED, SUMMARY_FAILED, winWords } from "@/data/words";
import { ANSWER_BOX_MAX } from "@/lib/client/speech";
import { elapsedMs, pauseTimer, resumeTimer, startTimer } from "@/lib/self-mastery/session/timer";
import { studyMethodLabel } from "@/lib/self-mastery/study-methods";
import { colors, radius, space, TOUCH } from "@/lib/theme";

type Phase = "loading" | "error" | "empty" | "card" | "revealed" | "self_explain" | "finishing" | "complete";

const clock = (ms: number) => `${Math.floor(ms / 60000)}:${String(Math.floor(ms / 1000) % 60).padStart(2, "0")}`;

export default function Session() {
  const drill = useLocalSearchParams<{ drill?: string }>().drill === "1";
  const [phase, setPhase] = useState<Phase>("loading");
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [lost, setLost] = useState<string | null>(null);
  const [built, setBuilt] = useState<BuiltSession | null>(null);
  const [cards, setCards] = useState<SessionCard[]>([]);
  const [index, setIndex] = useState(0);
  const [text, setText] = useState("");
  const [sure, setSure] = useState<Sure | null>(null);
  const [answer, setAnswer] = useState("");
  const [context, setContext] = useState<LessonContext | null>(null);
  const [busy, setBusy] = useState(false);
  const [own, setOwn] = useState("");
  const [done, setDone] = useState<FinishSessionResult | null>(null);
  const [graded, setGraded] = useState(0);
  const [elapsed, setElapsed] = useState("0:00");
  const timer = useRef(startTimer(0));
  const gap = useRef(rollNextInterstitialGap());
  const since = useRef(0);
  /** The AI feedback on the card on screen, once it has arrived: saved with the rating. */
  const ai = useRef<AnswerFeedback | null>(null);
  const card = cards[index] ?? null;

  useEffect(() => {
    let alive = true;
    void (async () => {
      const out = await save(() => (drill ? loadDrillSession() : loadTodaysSession()), { timeoutMs: SLOW_SAVE_TIMEOUT_MS });
      if (!alive) return;
      if (!out.ok) {
        setError(out.failure === "failed" ? (drill ? DRILL_LOAD_FAILED : LOAD_FAILED) : out.message);
        return setPhase("error");
      }
      const sequence = buildCardSequence(out.value.plan);
      setBuilt(out.value);
      setCards(sequence);
      setPhase(sequence.length === 0 ? "empty" : "card");
      // ratings kept on this phone from before are sent now
      void flush(out.value.session.id, sequence).then((r) => alive && r.lost && setLost(r.lost));
    })();
    return () => {
      alive = false;
    };
  }, [drill]);

  useEffect(() => {
    const sub = AppState.addEventListener("change", (s) => {
      timer.current = s === "active" ? resumeTimer(timer.current, Date.now()) : pauseTimer(timer.current, Date.now());
    });
    return () => sub.remove();
  }, []);

  useEffect(() => {
    if (phase === "card") {
      timer.current = startTimer(Date.now());
    }
  }, [phase, index]);

  useEffect(() => {
    if (phase !== "card" && phase !== "revealed") return;
    const id = setInterval(() => setElapsed(clock(elapsedMs(timer.current, Date.now()))), 1000);
    return () => clearInterval(id);
  }, [phase, index]);

  const finish = useCallback(async (session: BuiltSession) => {
    setPhase("finishing");
    const out = await save(() => finishSession(session.session.id), { timeoutMs: SLOW_SAVE_TIMEOUT_MS });
    if (!out.ok) {
      setError(out.failure === "signed_out" ? out.message : SUMMARY_FAILED);
      return setPhase("error");
    }
    setDone(out.value);
    setPhase("complete");
  }, []);

  function clearCard() {
    ai.current = null;
    setElapsed("0:00");
    setText("");
    setSure(null);
    setAnswer("");
    setContext(null);
  }

  async function showAnswer() {
    if (!card) return;
    setError(null);
    setBusy(true);
    const out = await save(() => reveal(card));
    setBusy(false);
    if (!out.ok) return setError(out.failure === "failed" ? REVEAL_FAILED : out.message);
    setAnswer(out.value.answer);
    setContext(out.value.context);
    setPhase("revealed");
  }

  async function rate(rating: Rating) {
    if (!card || !built) return;
    setError(null);
    setNotice(null);
    setBusy(true);
    const out = await save(() => grade(built, cards, { card, rating, elapsedMs: elapsedMs(timer.current, Date.now()), answeredText: text, confidence: sure, ai: ai.current }));
    setBusy(false);
    // nothing was kept: what was typed stays and the same buttons are still live
    if (!out.ok) return setError(out.failure === "failed" ? GRADE_FAILED : out.message);
    setNotice(out.value.notice);
    if (out.value.lost) setLost(out.value.lost);
    since.current += 1;
    if (out.value.counted) setGraded((n) => n + 1);
    clearCard();
    const last = index + 1 >= cards.length;
    if (!last && since.current >= gap.current) {
      since.current = 0;
      gap.current = rollNextInterstitialGap();
      setOwn("");
      return setPhase("self_explain");
    }
    if (last) return void finish(built);
    setIndex(index + 1);
    setPhase("card");
  }

  async function ownWords(skip: boolean) {
    if (!card || !built) return;
    setBusy(true);
    await save(() => logSelfExplanation({ lessonId: card.lessonId, sessionId: built.session.id, prompt: OWN_WORDS_PROMPT, response: skip ? null : own.trim() || null }));
    setBusy(false);
    // never blocks the session: an unsaved sentence is not worth holding anyone for
    if (index + 1 >= cards.length) return void finish(built);
    setIndex(index + 1);
    setPhase("card");
  }

  const close = () => (router.canGoBack() ? router.back() : router.replace("/review"));

  return (
    <SafeAreaView style={s.safe} edges={["top", "bottom"]}>
      <Stack.Screen options={{ presentation: "fullScreenModal" }} />
      <View style={s.top}>
        <T tone="muted" style={{ fontVariant: ["tabular-nums"] }}>
          {phase === "card" || phase === "revealed" ? elapsed : ""}
        </T>
        <Pressable accessibilityRole="button" accessibilityLabel="Close session" onPress={close} style={s.close}>
          <T tone="heading">✕</T>
        </Pressable>
      </View>
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === "ios" ? "padding" : undefined}>
        <ScrollView contentContainerStyle={s.body} keyboardShouldPersistTaps="handled">
          {notice && phase !== "error" ? <Note words={notice} onDismiss={() => setNotice(null)} /> : null}
          {lost && phase !== "error" ? <Note words={lost} bad onDismiss={() => setLost(null)} /> : null}
          {error && phase !== "error" ? <Note words={error} bad onDismiss={() => setError(null)} /> : null}

          {phase === "loading" ? (
            <>
              <Loading />
              <T tone="muted" style={s.center}>{drill ? "Loading your weak spots..." : "Loading today's session..."}</T>
            </>
          ) : null}
          {phase === "error" ? (
            <>
              <T tone="muted" style={s.center}>{error}</T>
              <Button title="Close" variant="outline" onPress={close} />
            </>
          ) : null}
          {phase === "empty" ? (
            <>
              <T tone="heading" style={s.center}>{drill ? "No weak spots to drill right now." : "No cards due today."}</T>
              <T tone="muted" style={s.center}>{drill ? "You're caught up." : "You're caught up on cards."}</T>
              <Button title="Close" variant="outline" onPress={close} />
            </>
          ) : null}

          {(phase === "card" || phase === "revealed") && card ? (
            <>
              <T tone="small" style={s.kind}>{drill ? "WEAK SPOT" : card.reason === "warm_up" ? "WARM-UP" : card.reason === "new" ? "NEW" : "DUE"}</T>
              <T tone="heading" style={[s.center, { fontSize: 20, lineHeight: 28 }]}>{card.prompt}</T>
              <TextInput accessibilityLabel="Your answer" value={text} onChangeText={setText} editable={phase === "card"} multiline maxLength={ANSWER_BOX_MAX} placeholder={ANSWER_PLACEHOLDER} placeholderTextColor={colors.mutedForeground} style={s.input} />
              {phase === "card" ? (
                <>
                  <Confidence value={sure} onChange={setSure} />
                  <Button title="Reveal answer" busy={busy} onPress={showAnswer} />
                </>
              ) : (
                <>
                  <Card>
                    <T tone="small">Answer</T>
                    <T>{answer}</T>
                  </Card>
                  {context?.mechanism ? (
                    <Card>
                      <T tone="small">Why it works</T>
                      <T>{context.mechanism}</T>
                    </Card>
                  ) : null}
                  {context?.actionTemplate ? (
                    <Card>
                      <T tone="small">Try this</T>
                      <T>{context.actionTemplate}</T>
                    </Card>
                  ) : null}
                  <AnswerFeedbackPanel key={card.id} cardId={card.id} answer={text} onFeedback={(f) => (ai.current = f)} />
                </>
              )}
            </>
          ) : null}

          {phase === "self_explain" ? (
            <>
              <T tone="small" style={s.kind}>IN YOUR OWN WORDS</T>
              <T style={s.center}>{OWN_WORDS_PROMPT}</T>
              <TextInput accessibilityLabel={OWN_WORDS_PROMPT} value={own} onChangeText={setOwn} multiline placeholder={OWN_WORDS_PLACEHOLDER} placeholderTextColor={colors.mutedForeground} style={s.input} />
              <Button title="Continue" busy={busy} onPress={() => ownWords(false)} />
              <Button title="Skip" variant="ghost" disabled={busy} onPress={() => ownWords(true)} />
            </>
          ) : null}

          {phase === "finishing" ? <T tone="muted" style={s.center}>Finishing up...</T> : null}
          {phase === "complete" && done ? (
            <>
              <T tone="title" style={s.center}>Session complete.</T>
              <T style={s.center}>{`You reviewed ${Math.max(done.cardsReviewed, graded)} card${Math.max(done.cardsReviewed, graded) === 1 ? "" : "s"}.`}</T>
              {done.streakDays !== null ? (
                <View style={{ alignItems: "center" }}>
                  <T tone="title" style={{ fontSize: 44 }}>{done.streakDays}</T>
                  <T tone="muted">day streak</T>
                </View>
              ) : null}
              {done.effortfulWin ? <T style={s.center}>{winWords(done.effortfulWin)}</T> : null}
              {done.studyMethods.length > 0 ? <T tone="small" style={s.center}>{done.studyMethods.map(studyMethodLabel).join(" · ")}</T> : null}
              <T tone="muted" style={s.center}>{done.dueTomorrow > 0 ? `${done.dueTomorrow} card${done.dueTomorrow === 1 ? "" : "s"} due tomorrow.` : "No cards due tomorrow yet."}</T>
              <Button title="Done" onPress={close} />
            </>
          ) : null}
        </ScrollView>
        {phase === "revealed" ? (
          // always in reach, however long the answer is
          <View style={s.bar}>
            {([1, 2, 3, 4] as const).map((r) => (
              <Choice key={r} words={RATING_LABEL[r]} disabled={busy} onPress={() => rate(r)} />
            ))}
          </View>
        ) : null}
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

function Note({ words, bad = false, onDismiss }: { words: string; bad?: boolean; onDismiss: () => void }) {
  return (
    <Card style={[{ flexDirection: "row", alignItems: "center" }, bad && { borderColor: colors.destructive }]}>
      <T tone={bad ? "error" : "muted"} style={{ flex: 1 }} accessibilityRole="alert">{words}</T>
      <Pressable accessibilityRole="button" accessibilityLabel="Dismiss" onPress={onDismiss} style={s.close}>
        <T tone="muted">✕</T>
      </Pressable>
    </Card>
  );
}

const s = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.background },
  top: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", paddingHorizontal: space(4) },
  close: { minWidth: TOUCH, minHeight: TOUCH, alignItems: "center", justifyContent: "center" },
  body: { padding: space(4), gap: space(4), flexGrow: 1, justifyContent: "center" },
  center: { textAlign: "center" },
  kind: { textAlign: "center", letterSpacing: 2 },
  input: { minHeight: 110, textAlignVertical: "top", borderWidth: 1, borderColor: colors.border, borderRadius: radius.md, padding: space(3), color: colors.foreground, fontSize: 16 },
  bar: { flexDirection: "row", gap: space(2), paddingHorizontal: space(4), paddingTop: space(3), paddingBottom: space(2), borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border },
});
