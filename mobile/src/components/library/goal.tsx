import { useState } from "react";

import { Fold } from "@/components/library/parts";
import { Button, Field, T } from "@/components/ui";
import { GOAL_MAX, saveBookGoal } from "@/data/book";
import { supabase } from "@/lib/supabase";

const NOT_SAVED = "Couldn't save the goal. Nothing was changed. Try again.";

/** The goal a book feeds, as on the web. */
export function Goal({ userId, bookId, goal }: { userId: string; bookId: string; goal: string | null }) {
  const [saved, setSaved] = useState(goal);
  const [text, setText] = useState(goal ?? "");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  async function save(next: string) {
    setBusy(true);
    setProblem(null);
    const out = await saveBookGoal(supabase, userId, bookId, next);
    setBusy(false);
    if (!out.ok) return setProblem(NOT_SAVED);
    setSaved(out.goal);
    setText(out.goal ?? "");
  }

  return (
    <Fold title={saved ? `Goal: ${saved}` : "Goal for this book"} line="Name a side of yourself this book helps">
      <T tone="small">Name a side of yourself this book helps, like charisma. The points you earn with this book count there too, on the Review page.</T>
      <Field label="Goal" value={text} onChangeText={setText} maxLength={GOAL_MAX} editable={!busy} />
      <Button title="Save" busy={busy} disabled={text.trim() === "" || text.trim() === saved} onPress={() => void save(text)} />
      {saved ? <Button title="Remove the goal" variant="outline" disabled={busy} onPress={() => void save("")} /> : null}
      {problem ? <T tone="error">{problem}</T> : null}
    </Fold>
  );
}
