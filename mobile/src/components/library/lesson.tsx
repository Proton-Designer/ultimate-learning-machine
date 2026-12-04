import { useState, type ReactNode } from "react";
import { StyleSheet, Text, View } from "react-native";

import { StrengthBar } from "@/components/library/parts";
import { Button, Card, T } from "@/components/ui";
import { readingTime, TIER_WORDS, type BookDetailLesson, type IdeaRank } from "@/data/book";
import { AI_EXAMPLE_NOTE } from "@/lib/self-mastery/example-note";
import { countWords } from "@/lib/self-mastery/reading-time";
import { colors, space } from "@/lib/theme";

const EVIDENCE = { author_anecdote: "Author anecdote", single_study: "Single study", strong_research: "Strong research base" } as const;

export type Own = { example: string | null; hasProfile: boolean } | "failed" | null;

function Part({ label, children }: { label: string; children: string }) {
  return (
    <View style={{ gap: space(0.5) }}>
      <T tone="small">{label}</T>
      <T>{children}</T>
    </View>
  );
}

/** One lesson: short until opened, then in the web's reading order. */
export function Lesson({ lesson, startOpen, own, ranking, buildsOn, tryThis }: { lesson: BookDetailLesson; startOpen: boolean; own: Own; ranking: IdeaRank | "unranked" | null; buildsOn: string[]; tryThis?: ReactNode }) {
  const [open, setOpen] = useState(startOpen);
  const reviewed = lesson.cards.filter((c) => c.state !== "new").length;
  const strength = lesson.cards.length > 0 ? <StrengthBar value={lesson.memoryStrength} label="This lesson" reviewed={reviewed} total={lesson.cards.length} /> : null;
  const toggle = <Button title={open ? "Close" : "Open lesson"} variant="outline" accessibilityLabel={`${open ? "Close" : "Open"} the lesson: ${lesson.title}`} onPress={() => setOpen(!open)} />;

  if (!open)
    return (
      <Card style={{ gap: space(3) }}>
        <View style={{ gap: space(1) }}>
          <T tone="heading">{lesson.title}</T>
          {lesson.coreClaim ? <T>{lesson.coreClaim}</T> : null}
        </View>
        {strength}
        {toggle}
      </Card>
    );

  const mine = own && own !== "failed" ? own.example : null;
  const place = lesson.pageRef !== null ? `p. ${lesson.pageRef}` : lesson.timePlace ? `at ${lesson.timePlace}` : null;
  const where = [lesson.sectionTitle, place].filter(Boolean).join(" · ");
  const words = countWords([lesson.title, lesson.mechanism, lesson.coreClaim, lesson.provenanceQuote, lesson.aiExample ?? null, mine, lesson.actionTemplate]);
  return (
    <Card style={{ gap: space(4) }}>
      <View style={{ gap: space(1) }}>
        <T tone="heading">{lesson.title}</T>
        <T tone="small">{readingTime(words)}</T>
        {ranking === "unranked" ? <T tone="small">Added after the ranking: not ranked.</T> : null}
        {ranking && ranking !== "unranked" ? (
          <T tone="small">
            {TIER_WORDS[ranking.tier]} (your AI): {ranking.reason}
          </T>
        ) : null}
        {buildsOn.length > 0 ? <T tone="small">Builds on (your AI): {buildsOn.join("; ")}</T> : null}
      </View>
      {lesson.mechanism ? <Part label="Why it works">{lesson.mechanism}</Part> : null}
      {lesson.coreClaim ? <Part label="The idea">{lesson.coreClaim}</Part> : null}
      <View style={{ gap: space(1.5) }}>
        <T tone="small">In the book&apos;s words</T>
        <View style={styles.quote}>
          <Text selectable style={styles.quoteText}>
            “{lesson.provenanceQuote}”
          </Text>
          {where ? <T tone="small">{where}</T> : null}
        </View>
      </View>
      {lesson.aiExample ? (
        <View style={{ gap: space(0.5) }}>
          <T tone="small">Example</T>
          <T>{lesson.aiExample}</T>
          <T tone="small">{AI_EXAMPLE_NOTE}</T>
        </View>
      ) : null}
      {own === "failed" ? <T tone="muted">Examples from your world couldn&apos;t be loaded just now.</T> : null}
      {own && own !== "failed" ? (
        <View style={{ gap: space(1) }}>
          <T tone="small">From your world</T>
          {own.example ? (
            <>
              <T>{own.example}</T>
              <T tone="small">Made by your AI from this lesson and what you wrote under About you. It can be wrong.</T>
            </>
          ) : (
            <T tone="muted">{own.hasProfile ? "No example yet. Ask your AI for one in the web app." : "Your own AI can give an example from your work, if you say a little about it under About you, in Settings."}</T>
          )}
        </View>
      ) : null}
      {lesson.actionTemplate ? <Part label="How to use it">{lesson.actionTemplate}</Part> : null}
      {tryThis}
      {lesson.evidenceStrength ? <T tone="small">{EVIDENCE[lesson.evidenceStrength]}</T> : null}
      {strength}
      {toggle}
    </Card>
  );
}

const styles = StyleSheet.create({
  quote: { borderLeftWidth: 4, borderLeftColor: colors.mutedForeground, paddingLeft: space(3), paddingVertical: space(2), gap: space(2) },
  quoteText: { color: colors.foreground, fontSize: 16, lineHeight: 24, fontStyle: "italic" },
});
