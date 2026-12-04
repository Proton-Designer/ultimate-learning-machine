// Shared pieces of the library, book, recall, concept map and settings screens.
import { Redirect, useFocusEffect, useRouter } from "expo-router";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";

import { Button, Loading, Screen, T } from "@/components/ui";
import { useAuth } from "@/lib/auth";
import { colors, radius, space, TOUCH } from "@/lib/theme";

/** A screen only for a signed-in person; it hands their id down. */
export function SignedIn({ children }: { children: (userId: string) => ReactNode }) {
  const { session, loading } = useAuth();
  if (loading)
    return (
      <Screen>
        <Loading />
      </Screen>
    );
  if (!session) return <Redirect href="/login" />;
  return <>{children(session.user.id)}</>;
}

export type Load<T> = { status: "loading" } | { status: "ok"; data: T } | { status: "failed" };

/** Reads when the screen comes into view (so it is fresh after going back). A failed first read says "failed"; it is never shown as empty. */
export function useLoad<T>(read: () => Promise<T>, key: string): [Load<T>, () => void] {
  const [state, setState] = useState<Load<T> & { key?: string }>({ status: "loading" });
  const reader = useRef(read);
  useEffect(() => {
    reader.current = read;
  });
  const turn = useRef(0);
  const run = useCallback(() => {
    const mine = ++turn.current;
    setState((s) => (s.key === key && s.status === "ok" ? s : { status: "loading", key }));
    reader.current().then(
      (data) => mine === turn.current && setState({ status: "ok", data, key }),
      // a later re-read that fails keeps what is on screen, with whatever the person has typed into it
      () => mine === turn.current && setState((s) => (s.key === key && s.status === "ok" ? s : { status: "failed", key })),
    );
  }, [key]);
  useFocusEffect(run);
  // what was read for another key (another book) is never shown here
  return [state.key === key ? state : { status: "loading" }, run];
}

export function Failed({ words, onRetry }: { words: string; onRetry: () => void }) {
  return (
    <View style={{ gap: space(3) }}>
      <T tone="muted" accessibilityRole="alert">
        {words}
      </T>
      <Button title="Try again" variant="outline" onPress={onRetry} />
    </View>
  );
}

export function Back({ title }: { title: string }) {
  const router = useRouter();
  return (
    <Pressable accessibilityRole="button" onPress={() => (router.canGoBack() ? router.back() : router.replace("/library"))} style={styles.back}>
      <Text style={styles.backText}>‹ {title}</Text>
    </Pressable>
  );
}

/** A card that is pressed to go somewhere. */
export function Row({ title, line, onPress }: { title: string; line?: string; onPress: () => void }) {
  return (
    <Pressable accessibilityRole="button" onPress={onPress} style={({ pressed }) => [styles.row, pressed && { opacity: 0.8 }]}>
      <Text style={styles.rowTitle}>{title}</Text>
      {line ? <T tone="small">{line}</T> : null}
    </Pressable>
  );
}

/** A section that starts closed and opens on a press. */
export function Fold({ title, line, startOpen = false, children }: { title: string; line?: string; startOpen?: boolean; children: ReactNode }) {
  const [open, setOpen] = useState(startOpen);
  return (
    <View style={styles.fold}>
      <Pressable accessibilityRole="button" accessibilityState={{ expanded: open }} onPress={() => setOpen(!open)} style={styles.foldHead}>
        <Text style={styles.rowTitle}>
          {open ? "▾" : "▸"} {title}
        </Text>
        {line ? <T tone="small">{line}</T> : null}
      </Pressable>
      {open ? <View style={{ gap: space(3), paddingHorizontal: space(4), paddingBottom: space(4) }}>{children}</View> : null}
    </View>
  );
}

const RAMP = ["#D6CFC1", "#C9B98C", "#A8AE72", "#6E9463", "#2F5D50"];

/** The web's memory strength bar: measured from the person's reviews, never padded. */
export function StrengthBar({ value, label, reviewed, total }: { value: number; label?: string; reviewed?: number; total?: number }) {
  const pct = Math.round(Math.max(0, Math.min(1, value)) * 100);
  return (
    <View style={{ gap: space(1) }} accessible accessibilityLabel={`${label ?? "Memory strength"}: ${pct}%`}>
      {label ? (
        <View style={{ flexDirection: "row", justifyContent: "space-between" }}>
          <T tone="small">{label}</T>
          <T tone="small">{pct}%</T>
        </View>
      ) : null}
      <View style={styles.track}>
        <View style={{ width: `${pct}%`, height: "100%", backgroundColor: RAMP[Math.min(4, Math.max(0, Math.floor(value * 5)))] }} />
      </View>
      {total !== undefined ? (
        <T tone="small">
          {reviewed ?? 0} of {total} card{total === 1 ? "" : "s"} reviewed
        </T>
      ) : null}
    </View>
  );
}

/** The web's flat cover: one color per book, its first letter. */
export function Cover({ title, hue }: { title: string; hue?: number | null }) {
  let h = hue ?? null;
  if (h === null) h = [...title].reduce((n, c) => (n * 31 + c.charCodeAt(0)) % 360, 0);
  return (
    <View style={[styles.cover, { backgroundColor: `hsl(${h}, 50%, 34%)` }]}>
      <Text style={styles.coverText}>{title.trim().charAt(0).toUpperCase() || "?"}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  back: { minHeight: TOUCH, justifyContent: "center", alignSelf: "flex-start", paddingRight: space(4) },
  backText: { color: colors.mutedForeground, fontSize: 16 },
  row: { minHeight: TOUCH, backgroundColor: colors.card, borderColor: colors.border, borderWidth: StyleSheet.hairlineWidth, borderRadius: radius.lg, padding: space(4), gap: space(1), justifyContent: "center" },
  rowTitle: { color: colors.foreground, fontSize: 16, fontWeight: "500" },
  fold: { backgroundColor: colors.card, borderColor: colors.border, borderWidth: StyleSheet.hairlineWidth, borderRadius: radius.lg },
  foldHead: { minHeight: TOUCH, padding: space(4), gap: space(1), justifyContent: "center" },
  track: { height: 6, borderRadius: 3, backgroundColor: colors.muted, overflow: "hidden" },
  cover: { width: 44, height: 44, borderRadius: radius.sm, alignItems: "center", justifyContent: "center" },
  coverText: { color: "#fff", fontSize: 18, fontWeight: "600" },
});
