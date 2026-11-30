import { createContext, useContext, type ReactNode } from "react";
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, TextInput, View, type TextInputProps } from "react-native";
import { SPACE, type Theme } from "./theme";

export const ThemeContext = createContext<Theme | null>(null);
export function useTheme(): Theme {
  const t = useContext(ThemeContext);
  if (!t) throw new Error("ThemeContext missing");
  return t;
}

export function Screen({ children, scroll = true }: { children: ReactNode; scroll?: boolean }) {
  const t = useTheme();
  if (!scroll) return <View style={{ flex: 1, backgroundColor: t.bg, padding: SPACE }}>{children}</View>;
  return (
    <ScrollView style={{ flex: 1, backgroundColor: t.bg }} contentContainerStyle={{ padding: SPACE, paddingBottom: SPACE * 3 }} keyboardShouldPersistTaps="handled">
      {children}
    </ScrollView>
  );
}

export function H1({ children }: { children: ReactNode }) {
  const t = useTheme();
  return (
    <Text accessibilityRole="header" style={[styles.h1, { color: t.text }]}>
      {children}
    </Text>
  );
}

export function H2({ children }: { children: ReactNode }) {
  const t = useTheme();
  return (
    <Text accessibilityRole="header" style={[styles.h2, { color: t.text }]}>
      {children}
    </Text>
  );
}

export function P({ children, muted, small, mono, selectable }: { children: ReactNode; muted?: boolean; small?: boolean; mono?: boolean; selectable?: boolean }) {
  const t = useTheme();
  return (
    <Text selectable={selectable} style={[styles.p, { color: muted ? t.muted : t.text }, small && styles.small, mono && styles.mono]}>
      {children}
    </Text>
  );
}

export function Button({ label, onPress, kind = "primary", disabled, hint }: { label: string; onPress: () => void; kind?: "primary" | "secondary" | "danger"; disabled?: boolean; hint?: string }) {
  const t = useTheme();
  const bg = kind === "primary" ? t.accent : "transparent";
  const fg = kind === "primary" ? t.onAccent : kind === "danger" ? t.danger : t.text;
  const border = kind === "primary" ? t.accent : kind === "danger" ? t.danger : t.border;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityHint={hint}
      accessibilityState={{ disabled: !!disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [styles.button, { backgroundColor: bg, borderColor: border, opacity: disabled ? 0.45 : pressed ? 0.75 : 1 }]}
    >
      <Text style={[styles.buttonText, { color: fg }]}>{label}</Text>
    </Pressable>
  );
}

export function Row({ children }: { children: ReactNode }) {
  return <View style={styles.row}>{children}</View>;
}

export function Notice({ children, kind = "info" }: { children: ReactNode; kind?: "info" | "warning" | "error" }) {
  const t = useTheme();
  return (
    <View accessibilityRole={kind === "error" ? "alert" : "summary"} style={[styles.notice, { backgroundColor: kind === "info" ? t.surface : t.warningBg, borderColor: kind === "error" ? t.danger : kind === "warning" ? t.accent : t.border }]}>
      <Text style={[styles.p, { color: t.text, marginBottom: 0 }]}>{children}</Text>
    </View>
  );
}

export function Card({ children, onPress, label }: { children: ReactNode; onPress?: () => void; label?: string }) {
  const t = useTheme();
  const style = [styles.card, { backgroundColor: t.surface, borderColor: t.border }];
  if (!onPress) return <View style={style}>{children}</View>;
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={label} onPress={onPress} style={({ pressed }) => [...style, pressed && { opacity: 0.8 }]}>
      {children}
    </Pressable>
  );
}

export function Field({ label, help, error, ...input }: TextInputProps & { label: string; help?: string; error?: string | null }) {
  const t = useTheme();
  return (
    <View style={styles.field}>
      <Text style={[styles.label, { color: t.text }]}>{label}</Text>
      {help ? <Text style={[styles.small, { color: t.muted, marginBottom: 6 }]}>{help}</Text> : null}
      <TextInput
        accessibilityLabel={label}
        accessibilityHint={help}
        placeholderTextColor={t.muted}
        {...input}
        style={[styles.input, { color: t.text, borderColor: error ? t.danger : t.border, backgroundColor: t.surface }, input.multiline && { minHeight: 140, textAlignVertical: "top" }]}
      />
      {error ? (
        <Text accessibilityRole="alert" style={[styles.small, { color: t.danger, marginTop: 4 }]}>
          {error}
        </Text>
      ) : null}
    </View>
  );
}

/** A group of mutually exclusive choices, announced as radio buttons. */
export function Choices<T extends string | number>({ label, options, value, onChange }: { label: string; options: { value: T; label: string }[]; value: T; onChange: (v: T) => void }) {
  const t = useTheme();
  return (
    <View style={styles.field} accessibilityRole="radiogroup" accessibilityLabel={label}>
      <Text style={[styles.label, { color: t.text }]}>{label}</Text>
      {options.map((o) => {
        const on = o.value === value;
        return (
          <Pressable key={String(o.value)} accessibilityRole="radio" accessibilityState={{ checked: on }} accessibilityLabel={o.label} onPress={() => onChange(o.value)} style={styles.choice}>
            <View style={[styles.radio, { borderColor: on ? t.accent : t.muted }]}>{on ? <View style={[styles.radioDot, { backgroundColor: t.accent }]} /> : null}</View>
            <Text style={[styles.p, { color: t.text, flex: 1, marginBottom: 0 }]}>{o.label}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

/** Compact single choice shown as a row of chips (for long lists such as categories and languages). */
export function Chips<T extends string | number>({ label, options, value, onChange }: { label: string; options: { value: T; label: string }[]; value: T; onChange: (v: T) => void }) {
  const t = useTheme();
  return (
    <View style={styles.field} accessibilityRole="radiogroup" accessibilityLabel={label}>
      <Text style={[styles.label, { color: t.text }]}>{label}</Text>
      <View style={styles.chips}>
        {options.map((o) => {
          const on = o.value === value;
          return (
            <Pressable
              key={String(o.value)}
              accessibilityRole="radio"
              accessibilityState={{ checked: on }}
              accessibilityLabel={o.label}
              onPress={() => onChange(o.value)}
              style={[styles.chip, { borderColor: on ? t.accent : t.border, backgroundColor: on ? t.accent : "transparent" }]}
            >
              <Text style={{ color: on ? t.onAccent : t.text, fontSize: 15 }}>{o.label}</Text>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

export function Check({ label, checked, onChange }: { label: string; checked: boolean; onChange: (v: boolean) => void }) {
  const t = useTheme();
  return (
    <Pressable accessibilityRole="checkbox" accessibilityState={{ checked }} accessibilityLabel={label} onPress={() => onChange(!checked)} style={styles.choice}>
      <View style={[styles.box, { borderColor: checked ? t.accent : t.muted, backgroundColor: checked ? t.accent : "transparent" }]}>{checked ? <Text style={{ color: t.onAccent, fontWeight: "700" }}>✓</Text> : null}</View>
      <Text style={[styles.p, { color: t.text, flex: 1, marginBottom: 0 }]}>{label}</Text>
    </Pressable>
  );
}

export function Loading({ label }: { label: string }) {
  const t = useTheme();
  return (
    <View accessibilityRole="progressbar" accessibilityLabel={label} style={styles.row}>
      <ActivityIndicator color={t.accent} />
      <Text style={[styles.p, { color: t.muted, marginLeft: 8, marginBottom: 0, flex: 1 }]}>{label}</Text>
    </View>
  );
}

export function Meta({ label, value, mono }: { label: string; value: string; mono?: boolean }) {
  const t = useTheme();
  return (
    <View style={{ marginBottom: 8 }}>
      <Text style={[styles.small, { color: t.muted }]}>{label}</Text>
      <Text selectable style={[styles.p, { color: t.text, marginBottom: 0 }, mono && styles.mono]}>
        {value}
      </Text>
    </View>
  );
}

export const styles = StyleSheet.create({
  h1: { fontSize: 28, fontWeight: "600", marginBottom: 12, fontFamily: "Georgia" },
  h2: { fontSize: 20, fontWeight: "600", marginTop: 16, marginBottom: 8, fontFamily: "Georgia" },
  p: { fontSize: 16, lineHeight: 23, marginBottom: 10 },
  small: { fontSize: 14, lineHeight: 20 },
  mono: { fontFamily: "Menlo", fontSize: 13 },
  label: { fontSize: 16, fontWeight: "600", marginBottom: 6 },
  button: { minHeight: 48, paddingHorizontal: 18, borderRadius: 10, borderWidth: 1.5, alignItems: "center", justifyContent: "center", marginRight: 10, marginBottom: 10 },
  buttonText: { fontSize: 16, fontWeight: "600" },
  row: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", marginBottom: 6 },
  notice: { borderWidth: 1, borderRadius: 10, padding: 12, marginBottom: 14 },
  card: { borderWidth: 1, borderRadius: 12, padding: 14, marginBottom: 12 },
  field: { marginBottom: 18 },
  input: { borderWidth: 1, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 10, fontSize: 16, minHeight: 48 },
  choice: { flexDirection: "row", alignItems: "center", minHeight: 44, paddingVertical: 6 },
  radio: { width: 22, height: 22, borderRadius: 11, borderWidth: 2, marginRight: 12, alignItems: "center", justifyContent: "center" },
  radioDot: { width: 10, height: 10, borderRadius: 5 },
  box: { width: 24, height: 24, borderRadius: 5, borderWidth: 2, marginRight: 12, alignItems: "center", justifyContent: "center" },
  chips: { flexDirection: "row", flexWrap: "wrap" },
  chip: { borderWidth: 1.5, borderRadius: 20, paddingHorizontal: 14, minHeight: 40, justifyContent: "center", marginRight: 8, marginBottom: 8 },
});
