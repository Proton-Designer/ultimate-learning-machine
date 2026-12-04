// A lesson's "From your world", in the web's words (components/self-mastery/own-example): the saved example, or the button that asks the
// person's own AI for one. It never asks by itself.
import { useRouter } from "expo-router";
import { useState } from "react";
import { View } from "react-native";

import { Button, T } from "@/components/ui";
import { makeExample, removeExample } from "@/data/server";
import { space } from "@/lib/theme";

/** Kept by the lesson, which stays on screen when it is closed: a request under way is never asked twice by closing and opening. */
export function useExample(lessonId: string, saved: string | null) {
  const [changed, setChanged] = useState<{ example: string | null } | null>(null);
  const [busy, setBusy] = useState<"making" | "removing" | null>(null);
  const [words, setWords] = useState<string | null>(null);

  async function make() {
    setBusy("making");
    setWords(null);
    const out = await makeExample(lessonId);
    setBusy(null);
    if (out.ok) setChanged({ example: out.example });
    else setWords(out.message);
  }
  async function remove() {
    setBusy("removing");
    setWords(null);
    const out = await removeExample(lessonId);
    setBusy(null);
    if (out.ok) setChanged({ example: null });
    else setWords(out.message);
  }
  return { example: changed ? changed.example : saved, busy, words, make, remove };
}

export function OwnExample({ state, lessonTitle, hasProfile }: { state: ReturnType<typeof useExample>; lessonTitle: string; hasProfile: boolean }) {
  const router = useRouter();
  const { example, busy, words, make, remove } = state;
  const ask = (label: string, name: string) => (
    <Button title={busy === "making" ? "Asking your AI…" : label} variant="outline" accessibilityLabel={`${name}: ${lessonTitle}`} disabled={busy !== null} onPress={() => void make()} />
  );
  return (
    <View style={{ gap: space(2) }}>
      <T tone="small">From your world</T>
      {example ? (
        <>
          <T selectable>{example}</T>
          <T tone="small">Made by your AI from this lesson and what you wrote under About you. It can be wrong.</T>
          {hasProfile ? ask("Make again", "Make the example again") : null}
          <Button title={busy === "removing" ? "Removing…" : "Remove"} variant="ghost" accessibilityLabel={`Remove the example: ${lessonTitle}`} disabled={busy !== null} onPress={() => void remove()} />
        </>
      ) : hasProfile ? (
        <>
          {ask("Example from my world", "Example from my world")}
          <T tone="small">One request with your own AI key. It sends this lesson and what you wrote under About you.</T>
        </>
      ) : (
        <>
          <T tone="muted">Your own AI can give an example from your work, if you say a little about it under About you, in Settings.</T>
          <Button title="About you, in Settings" variant="ghost" onPress={() => router.navigate("/settings")} />
        </>
      )}
      {words ? (
        <T accessibilityLiveRegion="polite" tone="muted">
          {words}
        </T>
      ) : null}
    </View>
  );
}
