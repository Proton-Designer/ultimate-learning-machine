// "Try this" on one idea: the web's sheet (components/promotions/promote-lesson-sheet.tsx), opened in place, saved through the web's phone route.
import { useState } from "react";
import { StyleSheet, TextInput, View } from "react-native";

import { Button, Card, T } from "@/components/ui";
import { save } from "@/data/save";
import { sendPromotion } from "@/data/server-actions";
import { ACTION_PLACEHOLDER, BOOK_WORDING, checkInOn, CUE_PLACEHOLDER, I_WILL, IF_THIS, NOT_NOW, PROMOTE_FAILED, SAVING, SHORTEN, START_TRYING, tooLong, TRY_THIS, tryFrom, TRYING, TRYING_UNKNOWN, WRITE_BOTH, YOUR_PLAN } from "@/data/words";
import { actionOver, cueOver, fromBookAction, planSentence } from "@/lib/promotions/plan";
import { hasAction, type PromotionOfLesson } from "@/lib/promotions/types";
import { colors, radius, space, TOUCH } from "@/lib/theme";

type Props = { lessonId: string; lessonTitle: string; actionTemplate: string | null; existing: PromotionOfLesson | null | "failed"; onSaved: () => void };

export function TryThis({ lessonId, lessonTitle, actionTemplate, existing, onSaved }: Props) {
  const [open, setOpen] = useState(false);
  const [parts, setParts] = useState(() => fromBookAction(actionTemplate ?? ""));
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  // no proposed action: nothing to try, and a button that cannot work is a broken promise
  if (!hasAction(actionTemplate)) return null;
  // not knowing whether it is already being tried is said, and no button is offered
  if (existing === "failed") return <T tone="small">{TRYING_UNKNOWN}</T>;
  if (existing) {
    return (
      <Card>
        <T tone="label">{TRYING}</T>
        <T>{existing.acceptedText}</T>
        <T tone="small">{checkInOn(existing.dueLabel)}</T>
      </Card>
    );
  }
  if (!open) return <Button title={TRY_THIS} variant="outline" onPress={() => setOpen(true)} />;

  // a longer text is never cut behind the person's back: it has to be shortened first (the server asks the same question)
  const overCue = cueOver(parts.cue);
  const overAction = actionOver(parts.action);
  const fits = overCue === 0 && overAction === 0;
  const plan = fits ? planSentence(parts.cue, parts.action) : "";

  async function start() {
    setError(null);
    setSaving(true);
    // an idea already being tried is refused, so a second try after "may not have been saved" cannot start it twice
    const out = await save(() => sendPromotion({ lessonId, cue: parts.cue, action: parts.action }), { failedMessage: PROMOTE_FAILED });
    setSaving(false);
    if (!out.ok) return setError(out.message);
    if (!out.value.ok) return setError(out.value.message);
    setOpen(false);
    onSaved();
  }

  return (
    <Card>
      <T tone="heading">{TRY_THIS}</T>
      <T tone="small">{tryFrom(lessonTitle)}</T>
      <T tone="label">{IF_THIS}</T>
      <TextInput accessibilityLabel={IF_THIS} value={parts.cue} onChangeText={(cue) => setParts((p) => ({ ...p, cue }))} multiline editable={!saving} placeholder={CUE_PLACEHOLDER} placeholderTextColor={colors.mutedForeground} style={s.box} />
      {overCue > 0 ? <T tone="error">{tooLong(overCue)}</T> : null}
      <T tone="label">{I_WILL}</T>
      <TextInput accessibilityLabel={I_WILL} value={parts.action} onChangeText={(action) => setParts((p) => ({ ...p, action }))} multiline editable={!saving} placeholder={ACTION_PLACEHOLDER} placeholderTextColor={colors.mutedForeground} style={s.box} />
      {overAction > 0 ? <T tone="error">{tooLong(overAction)}</T> : null}
      <T tone="small">{BOOK_WORDING}</T>
      {plan ? <T>{`${YOUR_PLAN} ${plan}`}</T> : <T tone="muted">{fits ? WRITE_BOTH : SHORTEN}</T>}
      {error ? (
        <T tone="error" accessibilityRole="alert">
          {error}
        </T>
      ) : null}
      <View style={s.row}>
        <Button
          title={NOT_NOW}
          variant="ghost"
          disabled={saving}
          onPress={() => {
            setOpen(false);
            setError(null); // what was typed stays: opening it again shows it
          }}
        />
        <Button title={saving ? SAVING : START_TRYING} disabled={saving || plan === ""} onPress={() => void start()} />
      </View>
    </Card>
  );
}

const s = StyleSheet.create({
  box: { minHeight: TOUCH * 1.5, borderWidth: 1, borderColor: colors.border, borderRadius: radius.md, padding: space(3), color: colors.foreground, fontSize: 16, textAlignVertical: "top" },
  row: { gap: space(2) },
});
