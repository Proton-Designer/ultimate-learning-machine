// The web's Review page: today's session, weak spots, check-ins, streak, points, goals and how sure you were. A part that can't be read says so.
import { router, useFocusEffect } from "expo-router";
import { useCallback, useState } from "react";
import { Pressable, RefreshControl, ScrollView, StyleSheet, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { CheckIns } from "@/components/check-ins";
import { Button, Card, Loading, T } from "@/components/ui";
import { loadReviewHome, type ReviewHome } from "@/data/stats";
import { calibrationWords, COMPARE_FAILED, GOAL_POINTS_FAILED, GOAL_POINTS_NONE, sessionCardWords, STREAK_FAILED, STREAK_RULE, streakWords, SURE_ABOUT, SURE_FAILED, SURE_NONE, XP_FAILED, XP_NOT, XP_RULE } from "@/data/words";
import { colors, space, TOUCH } from "@/lib/theme";

export default function Review() {
  const [home, setHome] = useState<ReviewHome | "loading" | "failed">("loading");
  const [refreshing, setRefreshing] = useState(false);
  const load = useCallback(async () => {
    try {
      setHome(await loadReviewHome());
    } catch {
      setHome("failed");
    }
  }, []);
  // read again every time the tab is shown, so a finished session is counted
  useFocusEffect(useCallback(() => void load(), [load]));

  return (
    <SafeAreaView style={s.safe} edges={["top"]}>
      <ScrollView contentContainerStyle={s.body} refreshControl={<RefreshControl tintColor={colors.mutedForeground} refreshing={refreshing} onRefresh={() => { setRefreshing(true); void load().finally(() => setRefreshing(false)); }} />}>
        <T tone="title">Review</T>
        <T tone="muted">Answer from memory, then check yourself. Cards come back when you are about to forget them.</T>
        {home === "loading" ? <Loading /> : null}
        {home === "failed" ? (
          <>
            <T tone="error" accessibilityRole="alert">Review couldn&apos;t be loaded just now.</T>
            <Button title="Try again" variant="outline" onPress={() => { setHome("loading"); void load(); }} />
          </>
        ) : null}
        {typeof home === "object" ? <Home home={home} onSaved={() => void load()} /> : null}
      </ScrollView>
    </SafeAreaView>
  );
}

function Home({ home, onSaved }: { home: ReviewHome; onSaved: () => void }) {
  const { due, more } = home;
  if (!more)
    return (
      <Card>
        <T tone="heading">Nothing to review yet</T>
        <T tone="muted">Cards appear here once a book has been added and processed.</T>
        <Button title="Go to your library" variant="outline" onPress={() => router.push("/library")} />
      </Card>
    );
  const start = sessionCardWords(due);
  const { streak, xp, goals, calibration, sure, checkIns } = more;
  return (
    <>
      <Card>
        <T tone="heading">{start.label}</T>
        {start.waiting ? <T tone="small">{start.waiting}</T> : null}
        {start.overLimit ? <T tone="small">{start.overLimit}</T> : null}
        {start.canStart ? <Button title="Start" onPress={() => router.push("/session")} /> : null}
      </Card>
      <Row title="Weak spots" words="The ideas you keep missing, and a short drill on them." onPress={() => router.push("/weak-spots")} />
      <CheckIns promotions={checkIns} onSaved={onSaved} />

      <Card>
        <T tone="label">Streak</T>
        {streak === "failed" ? (
          <T tone="muted">{STREAK_FAILED}</T>
        ) : (
          <>
            <View style={s.line}>
              <T tone="title">{`${streak.days} ${streak.days === 1 ? "day" : "days"}`}</T>
              <T tone="muted">{`longest ${streak.longest}`}</T>
            </View>
            <T tone="muted">{streakWords(streak)}</T>
          </>
        )}
        <Fold title="How streaks work">
          <T tone="small">{STREAK_RULE}</T>
        </Fold>
      </Card>

      <Card>
        <T tone="label">Points</T>
        {xp === "failed" ? (
          <T tone="muted">{XP_FAILED}</T>
        ) : (
          <>
            <T tone="title">{xp.total.toLocaleString("en-US")}</T>
            <T tone="muted">{`in all, ${xp.week.toLocaleString("en-US")} in the last 7 days`}</T>
            <T tone="small">{`Cards ${xp.recall}, written recall ${xp.freeRecall}, applied ${xp.applied}, final tests ${xp.tests}`}</T>
          </>
        )}
        <Fold title="How points work">
          {XP_RULE.map((r) => (
            <T key={r} tone="small">{`• ${r}`}</T>
          ))}
          <T tone="small">{XP_NOT}</T>
        </Fold>
      </Card>

      {goals === null ? null : (
        <Card>
          <T tone="label">My desired self</T>
          {goals === "failed" ? (
            <T tone="muted">{GOAL_POINTS_FAILED}</T>
          ) : goals.length === 0 ? (
            <T tone="muted">{GOAL_POINTS_NONE}</T>
          ) : (
            goals.map((g) => (
              <View key={g.goal}>
                <T>{g.goal}</T>
                <T tone="small">{`${g.xp.total.toLocaleString("en-US")} points, ${g.xp.week.toLocaleString("en-US")} in the last 7 days, ${g.books} ${g.books === 1 ? "book" : "books"}`}</T>
              </View>
            ))
          )}
        </Card>
      )}

      <Card>
        <T tone="label">How sure you were</T>
        {calibration === "failed" ? <T tone="muted">{COMPARE_FAILED}</T> : <Calibration verdict={calibration} />}
        <T tone="label">Sure, but missed</T>
        {sure === "failed" ? (
          <T tone="muted">{SURE_FAILED}</T>
        ) : sure.total === 0 ? (
          <T tone="muted">{SURE_NONE}</T>
        ) : (
          <>
            <T tone="small">{`${SURE_ABOUT}${sure.total > sure.shown.length ? ` Showing ${sure.shown.length} of ${sure.total}.` : ""}`}</T>
            {sure.shown.map((w) => (
              <View key={w.lessonId}>
                <T>{w.title}</T>
                <T tone="small">{w.bookTitle}</T>
              </View>
            ))}
          </>
        )}
        <Button title="All weak spots" variant="ghost" onPress={() => router.push("/weak-spots")} />
      </Card>
    </>
  );
}

function Calibration({ verdict }: { verdict: Exclude<NonNullable<ReviewHome["more"]>["calibration"], "failed"> }) {
  const w = calibrationWords(verdict);
  return (
    <>
      <T tone="muted">{w.lead}</T>
      {w.levels.map((l) => (
        <T key={l} tone="small">{l}</T>
      ))}
      {w.definition ? <T tone="small">{w.definition}</T> : null}
    </>
  );
}

function Row({ title, words, onPress }: { title: string; words: string; onPress: () => void }) {
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={`${title}. ${words}`} onPress={onPress}>
      <Card>
        <T tone="heading">{title}</T>
        <T tone="small">{words}</T>
      </Card>
    </Pressable>
  );
}

function Fold({ title, children }: { title: string; children: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <View style={{ gap: space(1) }}>
      <Pressable accessibilityRole="button" accessibilityState={{ expanded: open }} onPress={() => setOpen(!open)} style={s.fold}>
        <T tone="small">{`${open ? "▼" : "▶"} ${title}`}</T>
      </Pressable>
      {open ? children : null}
    </View>
  );
}

const s = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.background },
  body: { padding: space(4), gap: space(4), paddingBottom: space(10) },
  line: { flexDirection: "row", alignItems: "baseline", gap: space(2), flexWrap: "wrap" },
  fold: { minHeight: TOUCH, justifyContent: "center" },
});
