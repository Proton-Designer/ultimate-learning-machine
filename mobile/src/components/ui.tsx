import type { ReactNode } from "react";
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
  type PressableProps,
  type StyleProp,
  type TextInputProps,
  type TextProps,
  type ViewStyle,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { colors, radius, space, TOUCH } from "@/lib/theme";

/** A full screen that scrolls, inside the phone's safe area (notch, home bar). */
export function Screen({ children, scroll = true, edges = ["top"] }: { children: ReactNode; scroll?: boolean; edges?: ("top" | "bottom")[] }) {
  return (
    <SafeAreaView style={styles.safe} edges={edges}>
      {scroll ? (
        <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
          {children}
        </ScrollView>
      ) : (
        <View style={[styles.content, { flex: 1 }]}>{children}</View>
      )}
    </SafeAreaView>
  );
}

type Tone = "title" | "heading" | "body" | "muted" | "small" | "label" | "error";
export function T({ tone = "body", style, ...rest }: TextProps & { tone?: Tone }) {
  return <Text {...rest} style={[styles[tone], style]} />;
}

export function Card({ children, style }: { children: ReactNode; style?: StyleProp<ViewStyle> }) {
  return <View style={[styles.card, style]}>{children}</View>;
}

export function Button({
  title,
  onPress,
  variant = "primary",
  busy = false,
  disabled,
  ...rest
}: { title: string; variant?: "primary" | "outline" | "ghost"; busy?: boolean } & Omit<PressableProps, "children">) {
  const off = disabled || busy;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled: !!off, busy }}
      onPress={onPress}
      disabled={off}
      style={({ pressed }) => [styles.btn, styles[`btn_${variant}`], off && { opacity: 0.5 }, pressed && { opacity: 0.8 }]}
      {...rest}>
      {busy ? (
        <ActivityIndicator color={variant === "primary" ? colors.primaryForeground : colors.foreground} />
      ) : (
        <Text style={[styles.btnText, variant === "primary" && { color: colors.primaryForeground }]}>{title}</Text>
      )}
    </Pressable>
  );
}

export function Field({ label, ...rest }: TextInputProps & { label: string }) {
  return (
    <View style={{ gap: space(1.5) }}>
      <T tone="label">{label}</T>
      <TextInput accessibilityLabel={label} placeholderTextColor={colors.mutedForeground} style={[styles.input, rest.multiline && { minHeight: 96, textAlignVertical: "top" }]} {...rest} />
    </View>
  );
}

export function Loading() {
  return (
    <View style={{ padding: space(8), alignItems: "center" }}>
      <ActivityIndicator color={colors.mutedForeground} />
    </View>
  );
}

export const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.background },
  content: { padding: space(4), gap: space(4), paddingBottom: space(10) },
  title: { color: colors.foreground, fontSize: 28, fontWeight: "600" },
  heading: { color: colors.foreground, fontSize: 18, fontWeight: "600" },
  body: { color: colors.foreground, fontSize: 16, lineHeight: 23 },
  muted: { color: colors.mutedForeground, fontSize: 15, lineHeight: 21 },
  small: { color: colors.mutedForeground, fontSize: 13, lineHeight: 18 },
  label: { color: colors.foreground, fontSize: 14, fontWeight: "500" },
  error: { color: colors.destructive, fontSize: 14, lineHeight: 20 },
  card: { backgroundColor: colors.card, borderColor: colors.border, borderWidth: StyleSheet.hairlineWidth, borderRadius: radius.lg, padding: space(4), gap: space(2) },
  btn: { minHeight: TOUCH, borderRadius: radius.md, paddingHorizontal: space(4), paddingVertical: space(2), alignItems: "center", justifyContent: "center" },
  btn_primary: { backgroundColor: colors.primary },
  btn_outline: { borderWidth: 1, borderColor: colors.border, backgroundColor: colors.background },
  btn_ghost: { backgroundColor: "transparent" },
  btnText: { color: colors.foreground, fontSize: 16, fontWeight: "500", textAlign: "center" },
  input: { minHeight: TOUCH, borderWidth: 1, borderColor: colors.border, borderRadius: radius.md, paddingHorizontal: space(3), paddingVertical: space(2.5), color: colors.foreground, fontSize: 16, backgroundColor: colors.background },
});
