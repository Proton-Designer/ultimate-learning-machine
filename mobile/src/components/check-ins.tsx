// What was tried and is ready to be answered. Saving an answer needs the web server (it can't run on the phone yet), and the card says so.
import { View } from "react-native";

import { Card, T } from "@/components/ui";
import { CHECK_IN_ON_WEB, CHECK_INS_FAILED } from "@/data/words";
import type { DuePromotion } from "@/lib/promotions/types";
import { space } from "@/lib/theme";

export function CheckIns({ promotions }: { promotions: DuePromotion[] | "failed" }) {
  if (promotions === "failed") return <T tone="muted">{CHECK_INS_FAILED}</T>;
  if (promotions.length === 0) return null;
  return (
    <View style={{ gap: space(3) }}>
      <T tone="heading">{promotions.length === 1 ? "One thing you tried is ready for a check-in" : `${promotions.length} things you tried are ready for a check-in`}</T>
      {promotions.map((p) => (
        <Card key={p.id}>
          <T tone="small">{`From “${p.lessonTitle}” · started ${p.startedLabel}`}</T>
          <T>{p.acceptedText}</T>
          <T tone="small">{CHECK_IN_ON_WEB}</T>
        </Card>
      ))}
    </View>
  );
}
