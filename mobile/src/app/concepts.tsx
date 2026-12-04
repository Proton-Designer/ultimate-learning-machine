// The concept map: the web's words (components/self-mastery/concept-map and skill-tree). Reading only; no AI request.
import { useRouter } from "expo-router";
import { useState } from "react";
import { FlatList, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";

import { Back, Failed, Fold, SignedIn, useLoad } from "@/components/library/parts";
import { Button, Card, Loading, Screen, styles as ui, T } from "@/components/ui";
import { conceptProgress, loadConceptMap, nextStep, stepCounts, STEPS, type Concept, type ConceptMap, type ConceptSource, type SkillState, type StepKey } from "@/data/concepts";
import { supabase } from "@/lib/supabase";
import { colors, radius, space, TOUCH } from "@/lib/theme";

const PROGRESS_FAILED = "Your progress couldn't be loaded just now. The map itself is complete.";
const AI_MATCH = "AI match: your AI said these are the same idea. It can be wrong.";
const HOW = [
  "Seen: you answered one of its questions.",
  "Understood: its why question was last answered Good or Easy.",
  "Recalled: its recall question went well again on a later day, and you are still likely to remember it (70% or more).",
  "Applied: at a check-in on “Try this” you answered “I do this now”.",
  "Reading or scrolling never counts. A step can go down: Again or Hard takes it back, and a recall that has faded shows as Understood. Applied stays.",
];

function groupingNote(map: ConceptMap): string | null {
  if (map.lessonCount === 0) return null;
  if (map.bookCount < 2) return "With only one book there is nothing to merge yet. When another book shares an idea, it appears here once.";
  if (map.withVector === 0) return "Books are grouped only when they word an idea alike, so the same idea in different words can still appear twice.";
  return "Books are grouped when they word an idea alike or very nearly mean the same, so some repeats can remain.";
}

/** Four small blocks, as many filled as the step: shape as well as color, always beside the word. */
function StepMark({ step }: { step: number }) {
  return (
    <View style={{ flexDirection: "row", gap: 2 }} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      {[1, 2, 3, 4].map((n) => (
        <View key={n} style={[styles.block, n <= step && styles.blockOn]} />
      ))}
    </View>
  );
}

function Chip({ label, step, on, onPress }: { label: string; step?: number; on: boolean; onPress: () => void }) {
  return (
    <Pressable accessibilityRole="button" accessibilityState={{ selected: on }} onPress={onPress} style={[styles.chip, on && styles.chipOn]}>
      {step === undefined ? null : <StepMark step={step} />}
      <Text style={[styles.chipText, on && { fontWeight: "600" }]}>{label}</Text>
    </Pressable>
  );
}

function Source({ source, name, named }: { source: ConceptSource; name: string; named: boolean }) {
  const router = useRouter();
  return (
    <View style={styles.source}>
      {named ? null : <T tone="small">{source.bookTitle}</T>}
      <Pressable accessibilityRole="link" accessibilityLabel={`${source.title}, lesson in ${source.bookTitle}`} onPress={() => router.push(`/book/${source.bookId}?lesson=${source.lessonId}`)} style={styles.link}>
        <Text style={styles.linkText}>{source.title}</Text>
      </Pressable>
      {/* each book's own sentence stays visible, so grouping never hides what one of them says */}
      {source.claim && source.title !== name ? <T tone="muted">{source.claim}</T> : null}
      <Fold title={`Quote${source.page ? `, page ${source.page}` : source.time ? `, at ${source.time}` : ""}`}>
        <T selectable style={{ fontStyle: "italic" }}>
          “{source.quote}”
        </T>
      </Fold>
    </View>
  );
}

/** One idea, short: its name, one line and the step reached. Everything else opens on a press. */
function Entry({ concept, skill }: { concept: Concept; skill: SkillState }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const progress = skill.status === "ok" ? conceptProgress(concept, skill.byLesson) : null;
  // a one-book idea's "why" line names the book: its source doesn't name it again
  const named = concept.sources.length === 1 && concept.why.includes(concept.sources[0]!.bookTitle);
  const next = progress ? nextStep(progress.lesson) : null;
  const toggle = concept.bookCount > 1 ? `From ${concept.bookCount} books: why here, sources and quotes` : "Why here, source and quote";
  return (
    <Card>
      <T tone="heading">{concept.name}</T>
      {concept.sentence ? <T numberOfLines={open ? undefined : 1}>{concept.sentence}</T> : null}
      {concept.joinedBy === "ai" ? <T tone="label">{AI_MATCH}</T> : null}
      {progress && !open ? (
        <View style={styles.stepRow}>
          <StepMark step={progress.step} />
          <T tone="small">{STEPS[progress.step].word}</T>
        </View>
      ) : null}
      <Pressable accessibilityRole="button" accessibilityLabel={`${toggle}, ${concept.name}`} accessibilityState={{ expanded: open }} onPress={() => setOpen(!open)} style={styles.link}>
        <T tone="muted">
          {open ? "▾" : "▸"} {toggle}
        </T>
      </Pressable>
      {open ? (
        <View style={{ gap: space(3) }}>
          <T tone="small">
            {concept.why}
            {concept.joinedBy === "words" ? " Grouped because the wording is close." : concept.joinedBy === "meaning" ? " Grouped because the meaning is close." : ""}
          </T>
          {progress && next ? (
            <View style={{ gap: space(1) }}>
              <View style={styles.stepRow}>
                <StepMark step={progress.step} />
                <T tone="label">{STEPS[progress.step].word}</T>
                {progress.lesson.note === "faded" ? <T tone="small">(faded)</T> : null}
              </View>
              {concept.sources.length > 1 ? (
                <T tone="small">
                  From your furthest lesson: “{progress.source.title}” in {progress.source.bookTitle}.
                </T>
              ) : null}
              <T tone="muted">{progress.step === 4 ? next.text : `Next: ${next.text}`}</T>
              {next.to === "review" ? <Button title="Go to review" variant="ghost" accessibilityLabel={`Go to review for ${concept.name}`} onPress={() => router.push("/review")} /> : null}
              {next.to === "lesson" ? (
                <Button title="Open the lesson" variant="ghost" accessibilityLabel={`Open the lesson for ${concept.name}`} onPress={() => router.push(`/book/${progress.source.bookId}?lesson=${progress.source.lessonId}`)} />
              ) : null}
            </View>
          ) : null}
          {concept.sources.map((s) => (
            <Source key={s.lessonId} source={s} name={concept.name} named={named} />
          ))}
        </View>
      ) : null}
    </Card>
  );
}

type Item = { key: string } & ({ heading: string } | { concept: Concept });

function ConceptMapPage({ userId }: { userId: string }) {
  const router = useRouter();
  const [state, reload] = useLoad(() => loadConceptMap(supabase, userId), userId);
  const [filter, setFilter] = useState<StepKey | null>(null);

  if (state.status !== "ok")
    return (
      <Screen edges={["top", "bottom"]}>
        <Back title="Library" />
        <T tone="title">Concept map</T>
        {state.status === "loading" ? <Loading /> : <Failed words="The concept map couldn't be loaded just now." onRetry={reload} />}
      </Screen>
    );

  const { map, skill } = state.data;
  const byLesson = skill.status === "ok" ? skill.byLesson : null;
  // without progress there is nothing to filter by: everything is shown
  const shown = byLesson && filter ? map.concepts.filter((c) => STEPS[conceptProgress(c, byLesson)?.step ?? 0].key === filter) : map.concepts;
  const merged = map.concepts.filter((c) => c.bookCount > 1).length;
  const note = groupingNote(map);
  const counts = byLesson ? stepCounts(map.concepts, byLesson) : null;
  const group = (heading: string, list: Concept[]): Item[] => (list.length === 0 ? [] : [{ key: heading, heading: `${heading} (${list.length})` }, ...list.map((c) => ({ key: c.id, concept: c }))]);
  const items = [
    ...group(
      "Core ideas",
      shown.filter((c) => c.core),
    ),
    ...group(
      "Also worth knowing",
      shown.filter((c) => !c.core),
    ),
  ];

  const head = (
    <View style={{ gap: space(3) }}>
      <Back title="Library" />
      <T tone="title">Concept map</T>
      <T tone="muted">
        {map.lessonCount === 0
          ? "Every idea from your books in one list."
          : `${map.concepts.length} ${map.concepts.length === 1 ? "idea" : "ideas"} from ${map.bookCount} ${map.bookCount === 1 ? "book" : "books"}${merged > 0 ? `, ${merged} shared between books` : ""}.`}
      </T>
      {note ? <T tone="muted">{note}</T> : null}
      {map.bookCount > 1 ? <T tone="small">Finding matching ideas, comparing books and the two authors question are in the web app for now.</T> : null}
      {map.rankingsFailed ? <T tone="muted">Your AI rankings couldn&apos;t be loaded just now: ideas are placed by the lesson lists.</T> : null}
      {map.truncated ? <T tone="muted">Your library is very large: this map shows the first {map.lessonCount} lessons.</T> : null}
      {map.lessonCount === 0 ? (
        <Card>
          <T tone="heading">No ideas yet</T>
          <T tone="muted">When a book has finished processing, its lessons appear here.</T>
          <Button title="Go to your library" variant="outline" onPress={() => router.replace("/library")} />
        </Card>
      ) : null}
      {skill.status === "failed" ? <Failed words={PROGRESS_FAILED} onRetry={reload} /> : null}
      {counts ? (
        <>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: space(2) }}>
            <Chip label={`All (${map.concepts.length})`} on={filter === null} onPress={() => setFilter(null)} />
            {STEPS.map((s, i) => (
              <Chip key={s.key} label={`${s.word} (${counts[i]})`} step={i} on={filter === s.key} onPress={() => setFilter(s.key)} />
            ))}
          </ScrollView>
          <Fold title="How an idea lights up, and why it can go dim">
            {HOW.map((line) => (
              <T key={line} tone="muted">
                {line}
              </T>
            ))}
          </Fold>
        </>
      ) : null}
      {map.lessonCount > 0 && shown.length === 0 ? <T tone="muted">No ideas are at this step right now.</T> : null}
    </View>
  );

  return (
    <Screen scroll={false} edges={["top", "bottom"]}>
      <FlatList
        // the list runs to the bottom of the screen: its own padding is the space under the last card
        style={{ marginBottom: -space(10) }}
        data={items}
        keyExtractor={(i) => i.key}
        ListHeaderComponent={head}
        contentContainerStyle={{ gap: space(3), paddingBottom: space(8) }}
        renderItem={({ item }) =>
          "heading" in item ? (
            <Text accessibilityRole="header" style={[ui.heading, { marginTop: space(2) }]}>
              {item.heading}
            </Text>
          ) : (
            <Entry concept={item.concept} skill={skill} />
          )
        }
      />
    </Screen>
  );
}

export default function ConceptsScreen() {
  return <SignedIn>{(userId) => <ConceptMapPage userId={userId} />}</SignedIn>;
}

const styles = StyleSheet.create({
  block: { width: 10, height: 10, borderRadius: 3, borderWidth: 1, borderColor: colors.mutedForeground },
  blockOn: { backgroundColor: colors.primary, borderColor: colors.primary },
  chip: { minHeight: TOUCH, flexDirection: "row", alignItems: "center", gap: space(2), paddingHorizontal: space(3), borderRadius: TOUCH / 2, borderWidth: 1, borderColor: colors.border },
  chipOn: { borderColor: colors.foreground },
  chipText: { color: colors.foreground, fontSize: 14 },
  stepRow: { flexDirection: "row", alignItems: "center", gap: space(2), flexWrap: "wrap" },
  link: { minHeight: TOUCH, justifyContent: "center" },
  linkText: { color: colors.foreground, fontSize: 16, fontWeight: "500", textDecorationLine: "underline" },
  source: { borderLeftWidth: 2, borderLeftColor: colors.border, paddingLeft: space(3), gap: space(1), borderTopRightRadius: radius.sm },
});
