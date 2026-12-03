import { Children, createContext, Fragment, isValidElement, useContext, useState, type ComponentProps, type ReactNode } from "react";
import { ActivityIndicator, Alert, Modal, Platform, Pressable, ScrollView, StyleSheet, Switch, Text, TextInput, View, type AlertButton, type TextInputProps } from "react-native";
import { SafeAreaProvider, SafeAreaView } from "react-native-safe-area-context";
import Ionicons from "@expo/vector-icons/Ionicons";
import { RADIUS, S, TYPE, type Theme } from "./theme";

export const ThemeContext = createContext<Theme | null>(null);
export function useTheme(): Theme {
  const t = useContext(ThemeContext);
  if (!t) throw new Error("ThemeContext missing");
  return t;
}

export type IconName = ComponentProps<typeof Ionicons>["name"];

export function Icon({ name, size = 20, color, label }: { name: IconName; size?: number; color?: string; label?: string }) {
  const t = useTheme();
  return <Ionicons name={name} size={size} color={color ?? t.text2} accessibilityLabel={label} accessibilityElementsHidden={!label} importantForAccessibility={label ? "yes" : "no-hide-descendants"} />;
}

/** A screen with a large serif title, an optional trailing action and a quiet subtitle line. */
export function Screen({ title, subtitle, right, children, scroll = true }: { title?: string; subtitle?: ReactNode; right?: ReactNode; children: ReactNode; scroll?: boolean }) {
  const t = useTheme();
  const header = title ? (
    <View style={{ marginBottom: S.lg }}>
      <View style={{ flexDirection: "row", alignItems: "flex-end", justifyContent: "space-between" }}>
        <Text accessibilityRole="header" style={[TYPE.display, { color: t.text, flex: 1 }]}>
          {title}
        </Text>
        {right}
      </View>
      {subtitle ? <View style={{ marginTop: S.sm }}>{subtitle}</View> : null}
    </View>
  ) : null;
  if (!scroll)
    return (
      <View style={{ flex: 1, backgroundColor: t.bg, paddingHorizontal: S.lg, paddingTop: S.xl }}>
        {header}
        {children}
      </View>
    );
  return (
    <ScrollView style={{ flex: 1, backgroundColor: t.bg }} contentContainerStyle={{ paddingHorizontal: S.lg, paddingTop: S.xl, paddingBottom: S.xxxl }} keyboardShouldPersistTaps="handled">
      {header}
      {children}
    </ScrollView>
  );
}

export function P({ children, tone = "primary", size = "body", style }: { children: ReactNode; tone?: "primary" | "secondary" | "tertiary" | "danger" | "accent"; size?: "body" | "secondary" | "meta"; style?: object }) {
  const t = useTheme();
  const color = { primary: t.text, secondary: t.text2, tertiary: t.text3, danger: t.danger, accent: t.accentText }[tone];
  return <Text style={[TYPE[size], { color, marginBottom: S.sm }, style]}>{children}</Text>;
}

/** Small section label above a group. Uppercase only for Latin interface languages. */
export function SectionLabel({ children, upper = true }: { children: string; upper?: boolean }) {
  const t = useTheme();
  return (
    <Text accessibilityRole="header" style={[TYPE.label, { color: t.text3, marginBottom: S.sm, marginTop: S.xl, marginLeft: S.xs, letterSpacing: upper ? 0.8 : 0 }]}>
      {upper ? children.toLocaleUpperCase() : children}
    </Text>
  );
}

/** A grouped inset list: rows on a raised surface, separated by hairlines. */
export function Group({ label, footer, children, upper }: { label?: string; footer?: ReactNode; children: ReactNode; upper?: boolean }) {
  const t = useTheme();
  const items = Children.toArray(children).filter((c) => isValidElement(c));
  return (
    <View>
      {label ? <SectionLabel upper={upper}>{label}</SectionLabel> : <View style={{ height: S.lg }} />}
      <View style={{ backgroundColor: t.surface2, borderRadius: RADIUS.group, borderWidth: StyleSheet.hairlineWidth, borderColor: t.hairline, overflow: "hidden" }}>
        {items.map((c, i) => (
          <Fragment key={i}>
            {i > 0 ? <View style={{ height: StyleSheet.hairlineWidth, backgroundColor: t.hairline, marginLeft: S.lg }} /> : null}
            {c}
          </Fragment>
        ))}
      </View>
      {footer ? <View style={{ marginTop: S.sm, marginHorizontal: S.xs }}>{typeof footer === "string" ? <P tone="tertiary" size="meta">{footer}</P> : footer}</View> : null}
    </View>
  );
}

export function Row({
  label,
  detail,
  value,
  icon,
  onPress,
  chevron,
  selected,
  destructive,
  role,
  hint,
}: {
  label: string;
  detail?: string;
  value?: string;
  icon?: IconName;
  onPress?: () => void;
  chevron?: boolean;
  /** Shows a checkmark and announces the row as a selected radio option. */
  selected?: boolean;
  destructive?: boolean;
  role?: "button" | "radio" | "link";
  hint?: string;
}) {
  const t = useTheme();
  const color = destructive ? t.danger : t.text;
  const content = (
    <View style={{ flexDirection: "row", alignItems: "center", minHeight: 50, paddingHorizontal: S.lg, paddingVertical: S.md }}>
      {icon ? (
        <View style={{ marginRight: S.md }}>
          <Icon name={icon} color={destructive ? t.danger : t.text2} />
        </View>
      ) : null}
      <View style={{ flex: 1 }}>
        <Text style={[TYPE.body, { color }]}>{label}</Text>
        {detail ? <Text style={[TYPE.meta, { color: t.text3, marginTop: 2 }]}>{detail}</Text> : null}
      </View>
      {value ? <Text style={[TYPE.body, { color: t.text2, marginLeft: S.md, flexShrink: 1, textAlign: "right" }]} numberOfLines={2}>{value}</Text> : null}
      {selected !== undefined ? <View style={{ width: 24, alignItems: "flex-end" }}>{selected ? <Icon name="checkmark" color={t.text} /> : null}</View> : null}
      {chevron ? <Icon name="chevron-forward" size={16} color={t.text3} /> : null}
    </View>
  );
  if (!onPress) return content;
  return (
    <Pressable
      accessibilityRole={role ?? (selected !== undefined ? "radio" : "button")}
      accessibilityState={selected !== undefined ? { checked: selected } : undefined}
      accessibilityLabel={value ? `${label}, ${value}` : label}
      accessibilityHint={hint}
      onPress={onPress}
      style={({ pressed }) => (pressed ? { backgroundColor: t.surface1 } : null)}
    >
      {content}
    </Pressable>
  );
}

export function SwitchRow({ label, detail, value, onChange, disabled }: { label: string; detail?: string; value: boolean; onChange: (v: boolean) => void; disabled?: boolean }) {
  const t = useTheme();
  return (
    <View style={{ flexDirection: "row", alignItems: "center", minHeight: 50, paddingHorizontal: S.lg, paddingVertical: S.sm }}>
      <View style={{ flex: 1, marginRight: S.md }}>
        <Text style={[TYPE.body, { color: t.text }]}>{label}</Text>
        {detail ? <Text style={[TYPE.meta, { color: t.text3, marginTop: 2 }]}>{detail}</Text> : null}
      </View>
      <Switch accessibilityLabel={label} value={value} onValueChange={onChange} disabled={disabled} trackColor={{ true: t.trackOn, false: t.border }} thumbColor={t.dark ? "#F4F0E8" : "#FFFFFF"} ios_backgroundColor={t.border} />
    </View>
  );
}

/** A single choice shown as rows with a checkmark (instead of wrapping chip clouds). */
export function Options<T extends string | number>({ label, footer, options, value, onChange, upper }: { label?: string; footer?: string; options: { value: T; label: string; detail?: string }[]; value: T; onChange: (v: T) => void; upper?: boolean }) {
  return (
    <Group label={label} footer={footer} upper={upper}>
      {options.map((o) => (
        <Row key={String(o.value)} label={o.label} detail={o.detail} selected={o.value === value} onPress={() => onChange(o.value)} />
      ))}
    </Group>
  );
}

export function Button({ label, onPress, kind = "primary", disabled, icon, hint, full = true, center }: { label: string; onPress: () => void; kind?: "primary" | "secondary" | "plain" | "danger"; disabled?: boolean; icon?: IconName; hint?: string; full?: boolean; center?: boolean }) {
  const t = useTheme();
  const bg = kind === "primary" ? t.accent : kind === "secondary" ? t.surface2 : "transparent";
  const fg = kind === "primary" ? t.onAccent : kind === "danger" ? t.danger : kind === "plain" ? t.accentText : t.text;
  const border = kind === "secondary" ? t.border : "transparent";
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityHint={hint}
      accessibilityState={{ disabled: !!disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [
        { minHeight: kind === "plain" || kind === "danger" ? 44 : 50, borderRadius: RADIUS.button, borderWidth: kind === "secondary" ? 1 : 0, borderColor: border, backgroundColor: bg, paddingHorizontal: !full && (kind === "plain" || kind === "danger") ? 0 : S.lg, flexDirection: "row", alignItems: "center", justifyContent: "center", marginBottom: S.sm },
        full ? { alignSelf: "stretch" } : { alignSelf: center ? "center" : "flex-start" },
        { opacity: disabled ? 0.4 : pressed ? 0.7 : 1 },
      ]}
    >
      {icon ? (
        <View style={{ marginRight: S.sm }}>
          <Icon name={icon} size={18} color={fg} />
        </View>
      ) : null}
      <Text style={{ color: fg, fontSize: 17, fontWeight: "600", textAlign: "center" }}>{label}</Text>
    </Pressable>
  );
}

/** A small text action for headers (for example "New"). */
export function HeaderAction({ label, icon, onPress }: { label: string; icon: IconName; onPress: () => void }) {
  const t = useTheme();
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={label} onPress={onPress} hitSlop={8} style={({ pressed }) => ({ flexDirection: "row", alignItems: "center", minHeight: 44, paddingLeft: S.md, opacity: pressed ? 0.6 : 1 })}>
      <Icon name={icon} size={22} color={t.accentText} />
      <Text style={{ color: t.accentText, fontSize: 17, fontWeight: "600", marginLeft: 6 }}>{label}</Text>
    </Pressable>
  );
}

export function Notice({ children, kind = "info" }: { children: ReactNode; kind?: "info" | "warning" | "error" }) {
  const t = useTheme();
  const icon: IconName = kind === "error" ? "alert-circle-outline" : kind === "warning" ? "time-outline" : "information-circle-outline";
  return (
    <View accessibilityRole={kind === "error" ? "alert" : undefined} style={{ flexDirection: "row", borderLeftWidth: 3, borderLeftColor: kind === "error" ? t.danger : kind === "warning" ? t.accent : t.border, backgroundColor: t.surface1, borderRadius: 6, padding: S.md, marginBottom: S.md }}>
      <View style={{ marginRight: S.sm, marginTop: 2 }}>
        <Icon name={icon} size={18} color={kind === "error" ? t.danger : t.text2} />
      </View>
      <Text style={[TYPE.secondary, { color: t.text, flex: 1 }]}>{children}</Text>
    </View>
  );
}

export function Field({ label, help, error, footer, ...input }: TextInputProps & { label: string; help?: string; error?: string | null; footer?: string }) {
  const t = useTheme();
  const [focused, setFocused] = useState(false);
  return (
    <View style={{ marginBottom: S.lg }}>
      <Text style={[TYPE.label, { color: t.text, fontSize: 15, marginBottom: S.xs }]}>{label}</Text>
      {help ? <Text style={[TYPE.meta, { color: t.text3, marginBottom: S.sm }]}>{help}</Text> : null}
      <TextInput
        accessibilityLabel={label}
        accessibilityHint={help}
        placeholderTextColor={t.text3}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        {...input}
        style={[
          TYPE.body,
          { color: t.text, borderWidth: focused ? 2 : 1, borderColor: error ? t.danger : focused ? t.indicator : t.border, backgroundColor: t.surface2, borderRadius: RADIUS.control, paddingHorizontal: S.md, paddingVertical: S.md - (focused ? 1 : 0), minHeight: 48 },
          input.multiline ? { minHeight: 120, textAlignVertical: "top" } : null,
          input.style,
        ]}
      />
      {footer ? <Text style={[TYPE.meta, { color: t.text3, marginTop: S.xs }]}>{footer}</Text> : null}
      {error ? (
        <Text accessibilityRole="alert" style={[TYPE.meta, { color: t.danger, marginTop: S.xs }]}>
          {error}
        </Text>
      ) : null}
    </View>
  );
}

export function Check({ label, checked, onChange }: { label: string; checked: boolean; onChange: (v: boolean) => void }) {
  const t = useTheme();
  return (
    <Pressable accessibilityRole="checkbox" accessibilityState={{ checked }} accessibilityLabel={label} onPress={() => onChange(!checked)} style={{ flexDirection: "row", alignItems: "flex-start", minHeight: 48, paddingVertical: S.md, paddingHorizontal: S.lg }}>
      <View style={{ width: 24, height: 24, borderRadius: 5, borderWidth: 2, borderColor: checked ? t.indicator : t.border, backgroundColor: checked ? t.indicator : "transparent", alignItems: "center", justifyContent: "center", marginRight: S.md, marginTop: 1 }}>
        {checked ? <Ionicons name="checkmark" size={16} color={t.onIndicator} /> : null}
      </View>
      <Text style={[TYPE.body, { color: t.text, flex: 1 }]}>{label}</Text>
    </Pressable>
  );
}

export function Loading({ label }: { label: string }) {
  const t = useTheme();
  return (
    <View accessibilityRole="progressbar" accessibilityLabel={label} style={{ flexDirection: "row", alignItems: "center", paddingVertical: S.md }}>
      <ActivityIndicator color={t.text2} />
      <Text style={[TYPE.secondary, { color: t.text2, marginLeft: S.md, flex: 1 }]}>{label}</Text>
    </View>
  );
}

/** A quiet empty state: one serif sentence. */
export function Empty({ children, action }: { children: string; action?: ReactNode }) {
  const t = useTheme();
  return (
    <View style={{ alignItems: "center", paddingVertical: S.xxxl, paddingHorizontal: S.xl }}>
      <View style={{ width: 24, height: 1, backgroundColor: t.accent, marginBottom: S.lg }} />
      <Text style={[TYPE.memory, { color: t.text2, textAlign: "center", marginBottom: S.lg }]}>{children}</Text>
      {action}
    </View>
  );
}

export function Meta({ label, value, mono }: { label: string; value: string; mono?: boolean }) {
  const t = useTheme();
  return (
    <View style={{ marginBottom: S.md }}>
      <Text style={[TYPE.meta, { color: t.text3 }]}>{label}</Text>
      <Text selectable style={[mono ? TYPE.mono : TYPE.body, { color: t.text, writingDirection: mono ? "ltr" : undefined }]}>
        {value}
      </Text>
    </View>
  );
}

/** A short gold rule: the one ornament of the app, used to mark public artifacts. */
export function Rule({ width = 24 }: { width?: number }) {
  const t = useTheme();
  return <View style={{ width, height: 1, backgroundColor: t.accent, marginVertical: S.md }} />;
}

/**
 * A sheet presented over the current tab: a native page sheet on iOS, a full-screen layer on Android. Android draws
 * apps edge to edge, so there the sheet keeps clear of the status and navigation bars itself.
 */
export function Sheet({ visible, onClose, title, closeLabel, right, children }: { visible: boolean; onClose: () => void; title: string; closeLabel: string; right?: ReactNode; children: ReactNode }) {
  const t = useTheme();
  const android = Platform.OS === "android";
  const Frame = android ? AndroidFrame : View;
  return (
    <Modal visible={visible} animationType="slide" presentationStyle="pageSheet" onRequestClose={onClose} statusBarTranslucent={android} navigationBarTranslucent={android}>
      <ThemeContext.Provider value={t}>
        <Frame style={{ flex: 1, backgroundColor: t.bg }}>
          <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", minHeight: 56, paddingHorizontal: S.sm, borderBottomWidth: StyleSheet.hairlineWidth, borderColor: t.hairline }}>
            <Pressable accessibilityRole="button" accessibilityLabel={closeLabel} onPress={onClose} hitSlop={8} style={{ minHeight: 44, minWidth: 80, justifyContent: "center", paddingHorizontal: S.sm }}>
              <Text style={{ color: t.accentText, fontSize: 17 }}>{closeLabel}</Text>
            </Pressable>
            <Text accessibilityRole="header" numberOfLines={1} style={{ color: t.text, fontSize: 17, fontWeight: "600", flex: 1, textAlign: "center" }}>
              {title}
            </Text>
            <View style={{ minWidth: 80, alignItems: "flex-end" }}>{right}</View>
          </View>
          {children}
        </Frame>
      </ThemeContext.Provider>
    </Modal>
  );
}

function AndroidFrame({ style, children }: { style: object; children: ReactNode }) {
  return (
    <SafeAreaProvider>
      <SafeAreaView edges={["top", "bottom", "left", "right"]} style={style}>
        {children}
      </SafeAreaView>
    </SafeAreaProvider>
  );
}

/** A choice list in a sheet, for long lists such as languages. */
export function PickerSheet<T extends string>({ visible, title, closeLabel, options, value, onSelect, onClose }: { visible: boolean; title: string; closeLabel: string; options: { value: T; label: string }[]; value: T; onSelect: (v: T) => void; onClose: () => void }) {
  return (
    <Sheet visible={visible} onClose={onClose} title={title} closeLabel={closeLabel}>
      <ScrollView contentContainerStyle={{ padding: S.lg, paddingBottom: S.xxxl }}>
        <Options
          options={options}
          value={value}
          onChange={(v) => {
            onSelect(v);
            onClose();
          }}
        />
      </ScrollView>
    </Sheet>
  );
}

/** Two or three mutually exclusive views of one screen, as a native-looking segmented control. */
export function Segmented<T extends string>({ options, value, onChange }: { options: { value: T; label: string }[]; value: T; onChange: (v: T) => void }) {
  const t = useTheme();
  return (
    <View accessibilityRole="tablist" style={{ flexDirection: "row", backgroundColor: t.surface1, borderRadius: RADIUS.control, padding: 2, marginBottom: S.lg }}>
      {options.map((o) => {
        const on = o.value === value;
        return (
          <Pressable
            key={o.value}
            accessibilityRole="tab"
            accessibilityState={{ selected: on }}
            accessibilityLabel={o.label}
            onPress={() => onChange(o.value)}
            style={{ flex: 1, minHeight: 36, borderRadius: RADIUS.control - 2, alignItems: "center", justifyContent: "center", backgroundColor: on ? t.surface2 : "transparent", borderWidth: on ? StyleSheet.hairlineWidth : 0, borderColor: t.hairline }}
          >
            <Text style={[TYPE.secondary, { color: on ? t.text : t.text2, fontWeight: on ? "600" : "400" }]}>{o.label}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

/**
 * A confirmation dialog. Android cuts an alert's title after two lines, so there a long title is shown as the message
 * instead (followed by the message, if any); iOS shows titles in full.
 */
export function confirmAlert(title: string, message: string | undefined, buttons: AlertButton[]): void {
  if (Platform.OS === "android" && title.length > 40) Alert.alert("", message ? `${title}\n\n${message}` : title, buttons);
  else Alert.alert(title, message, buttons);
}
