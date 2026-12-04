// "How sure are you?" and the small choice buttons that sit side by side, large enough for a thumb at 320 points wide.
import { Pressable, StyleSheet, Text, View } from "react-native";

import { CONFIDENCE_LABEL } from "@/data/words";
import type { Confidence as Sure } from "@/data/review";
import { colors, radius, space, TOUCH } from "@/lib/theme";

export function Choice({ words, hint, on = false, disabled = false, onPress }: { words: string; hint?: string; on?: boolean; disabled?: boolean; onPress: () => void }) {
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={hint ? `${words}: ${hint}` : words} accessibilityState={{ selected: on, disabled }} disabled={disabled} onPress={onPress} style={({ pressed }) => [s.choice, on && s.on, disabled && { opacity: 0.5 }, pressed && { opacity: 0.8 }]}>
      <Text style={[s.words, on && { color: colors.primaryForeground }]} numberOfLines={1} adjustsFontSizeToFit>
        {words}
      </Text>
    </Pressable>
  );
}

export function Confidence({ value, onChange, disabled = false }: { value: Sure | null; onChange: (next: Sure) => void; disabled?: boolean }) {
  return (
    <View accessibilityLabel="How sure are you?" style={s.row}>
      {(["sure", "think_so", "guessing"] as const).map((v) => (
        <Choice key={v} words={CONFIDENCE_LABEL[v]} on={value === v} disabled={disabled} onPress={() => onChange(v)} />
      ))}
    </View>
  );
}

const s = StyleSheet.create({
  row: { flexDirection: "row", gap: space(2) },
  choice: { flex: 1, minHeight: TOUCH, borderWidth: 1, borderColor: colors.border, borderRadius: radius.md, alignItems: "center", justifyContent: "center", paddingHorizontal: space(1), backgroundColor: colors.background },
  on: { backgroundColor: colors.primary, borderColor: colors.primary },
  words: { color: colors.foreground, fontSize: 15, fontWeight: "500" },
});
