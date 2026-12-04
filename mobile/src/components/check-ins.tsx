// What was tried and is ready to be answered: the web's check-in card (components/promotions/verdict-card.tsx), saved through the web's phone route.
import { useRef, useState } from "react";
import { StyleSheet, TextInput, View } from "react-native";

import { Choice } from "@/components/confidence";
import { Card, T } from "@/components/ui";
import { save } from "@/data/save";
import { sendVerdict } from "@/data/server-actions";
import { ADOPTED, CHECK_INS_FAILED, deferredWords, DID_IT_WORK, DIDNT_STICK, FINAL_ANSWERS, NEEDS_REASON, SAVE_DIDNT_STICK, STILL_TESTING, VERDICT_FAILED, WHAT_DIDNT, WHAT_HAPPENED } from "@/data/words";
import type { DuePromotion, Verdict } from "@/lib/promotions/types";
import { colors, radius, space, TOUCH } from "@/lib/theme";

/** The action cuts here too (promotion-actions.ts). */
const REASON_MAX_CHARS = 1_000;

function VerdictCard({ promotion, onSaved }: { promotion: DuePromotion; onSaved: () => void }) {
  const [reason, setReason] = useState("");
  /** "Didn't stick" was pressed with nothing written: say that it is needed, and wait. */
  const [needsReason, setNeedsReason] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const field = useRef<React.ComponentRef<typeof TextInput>>(null);

  async function send(verdict: Verdict) {
    setError(null);
    setSaving(true);
    // an answer to this check-in is saved once (its id is worked out from how many came before), so a second try cannot double it
    const out = await save(() => sendVerdict({ promotionId: promotion.id, verdict, reason, answered: promotion.answered }), { failedMessage: VERDICT_FAILED });
    setSaving(false);
    if (!out.ok) return setError(out.message);
    if (!out.value.ok) return setError(out.value.message);
    onSaved();
  }

  function submit(verdict: Verdict) {
    if (verdict === "abandoned" && !reason.trim()) {
      setNeedsReason(true); // ask first, save second
      setError(null);
      field.current?.focus();
      return;
    }
    void send(verdict);
  }

  return (
    <Card>
      <T tone="small">{`From “${promotion.lessonTitle}” · started ${promotion.startedLabel}`}</T>
      <T>{promotion.acceptedText}</T>
      {promotion.timesDeferred > 0 ? <T tone="small">{deferredWords(promotion.timesDeferred)}</T> : null}
      <T>{DID_IT_WORK}</T>
      <T tone="small">{FINAL_ANSWERS}</T>
      <T tone="small">{needsReason ? WHAT_DIDNT : WHAT_HAPPENED}</T>
      <TextInput
        ref={field}
        accessibilityLabel={needsReason ? WHAT_DIDNT : WHAT_HAPPENED}
        value={reason}
        onChangeText={setReason}
        multiline
        maxLength={REASON_MAX_CHARS}
        editable={!saving}
        style={s.box}
      />
      {needsReason ? <T tone="small">{NEEDS_REASON}</T> : null}
      {error ? (
        <T tone="error" accessibilityRole="alert">
          {error}
        </T>
      ) : null}
      <View style={s.row}>
        <Choice words={ADOPTED} disabled={saving} onPress={() => submit("adopted")} />
        <Choice words={STILL_TESTING} disabled={saving} onPress={() => submit("still_testing")} />
      </View>
      <View style={s.row}>
        <Choice words={needsReason ? SAVE_DIDNT_STICK : DIDNT_STICK} disabled={saving} onPress={() => submit("abandoned")} />
      </View>
    </Card>
  );
}

/** Nothing at all when nothing is due; "failed" says so. */
export function CheckIns({ promotions, onSaved }: { promotions: DuePromotion[] | "failed"; onSaved: () => void }) {
  if (promotions === "failed") return <T tone="muted">{CHECK_INS_FAILED}</T>;
  if (promotions.length === 0) return null;
  return (
    <View style={{ gap: space(3) }}>
      <T tone="heading">{promotions.length === 1 ? "One thing you tried is ready for a check-in" : `${promotions.length} things you tried are ready for a check-in`}</T>
      {promotions.map((p) => (
        <VerdictCard key={`${p.id}:${p.answered}`} promotion={p} onSaved={onSaved} />
      ))}
    </View>
  );
}

const s = StyleSheet.create({
  box: { minHeight: TOUCH * 1.5, borderWidth: 1, borderColor: colors.border, borderRadius: radius.md, padding: space(3), color: colors.foreground, fontSize: 16, textAlignVertical: "top" },
  row: { flexDirection: "row", gap: space(2) },
});
