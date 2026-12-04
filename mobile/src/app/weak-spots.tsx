// The web's Weak spots page and its drill, worked out from the person's saved answers each time it is shown.
import { router, useFocusEffect } from "expo-router";
import { useCallback, useState } from "react";
import { ScrollView, StyleSheet } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { Button, Card, Loading, T } from "@/components/ui";
import { loadMyWeakSpots, type WeakSpot } from "@/data/stats";
import { DRILL_WORDS, WAITING_WORDS, WEAK_FAILED, WEAK_NONE, WEAK_RULE, whyListed } from "@/data/words";
import { DRILL_MAX } from "@/lib/self-mastery/weak-spots/limits";
import { colors, space } from "@/lib/theme";

export default function WeakSpots() {
  const [spots, setSpots] = useState<WeakSpot[] | "loading" | "failed">("loading");
  const load = useCallback(async () => {
    try {
      setSpots(await loadMyWeakSpots());
    } catch {
      setSpots("failed");
    }
  }, []);
  useFocusEffect(useCallback(() => void load(), [load]));
  const sure = Array.isArray(spots) ? spots.filter((x) => x.sureMiss).length : 0;
  return (
    <SafeAreaView style={s.safe} edges={["top", "bottom"]}>
      <ScrollView contentContainerStyle={s.body}>
        <Button title="← Back to review" variant="ghost" onPress={() => (router.canGoBack() ? router.back() : router.replace("/review"))} />
        <T tone="title">Weak spots</T>
        <T tone="muted">The ideas you keep missing, worked out from your own answers.</T>
        {spots === "loading" ? <Loading /> : null}
        {spots === "failed" ? <T tone="error" accessibilityRole="alert">{WEAK_FAILED}</T> : null}
        {Array.isArray(spots) ? (
          <>
            <T tone="small">{WEAK_RULE}</T>
            {spots.length === 0 ? (
              <T>{WEAK_NONE}</T>
            ) : (
              <>
                <Card>
                  <T>{`${spots.length} ${spots.length === 1 ? "idea" : "ideas"}${sure > 0 ? `, ${sure} of them missed after you were sure` : ""}`}</T>
                  <Button title={`Drill these (${Math.min(spots.length, DRILL_MAX)} ${Math.min(spots.length, DRILL_MAX) === 1 ? "card" : "cards"})`} onPress={() => router.push("/session?drill=1")} />
                  <T tone="small">{DRILL_WORDS}</T>
                </Card>
                {spots.map((w) => (
                  <Card key={w.lessonId}>
                    <T tone="heading">{w.title}</T>
                    <T tone="muted">{whyListed(w)}</T>
                    {w.wellSinceMiss ? <T tone="small">{WAITING_WORDS}</T> : null}
                    <T tone="small">{w.bookTitle}</T>
                  </Card>
                ))}
              </>
            )}
          </>
        ) : null}
      </ScrollView>
    </SafeAreaView>
  );
}

const s = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.background },
  body: { padding: space(4), gap: space(4), paddingBottom: space(10) },
});
