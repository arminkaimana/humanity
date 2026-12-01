import { useState } from "react";
import { Platform, Pressable, ScrollView, Text, View, useColorScheme } from "react-native";
import DateTimePicker from "@react-native-community/datetimepicker";
import { useTheme } from "./components";
import { RADIUS, S, TYPE } from "./theme";

/**
 * The opening date of a letter: quick choices, and the system date wheel for any day (iOS: the inline spinner;
 * Android: the system date dialog). Dates are whole days, at the start of the chosen day in local time.
 */
export function DateWheel({
  value,
  onChange,
  minimum,
  maximum,
  quick,
  locale,
  chooseLabel,
}: {
  value: Date;
  onChange: (d: Date) => void;
  minimum: Date;
  maximum: Date;
  quick: { label: string; date: Date }[];
  locale: string;
  chooseLabel: string;
}) {
  const theme = useTheme();
  const scheme = useColorScheme();
  const [androidOpen, setAndroidOpen] = useState(false);
  const day = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate());
  const same = (a: Date, b: Date) => day(a).getTime() === day(b).getTime();
  return (
    <View>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: S.sm, paddingBottom: S.md }}>
        {quick.map((q) => {
          const on = same(q.date, value);
          return (
            <Pressable
              key={q.label}
              accessibilityRole="button"
              accessibilityState={{ selected: on }}
              onPress={() => onChange(day(q.date))}
              style={{ paddingHorizontal: S.md, minHeight: 36, justifyContent: "center", borderRadius: RADIUS.control, borderWidth: 1, borderColor: on ? theme.accent : theme.border, backgroundColor: on ? theme.surface1 : theme.surface2 }}
            >
              <Text style={[TYPE.secondary, { color: on ? theme.text : theme.text2 }]}>{q.label}</Text>
            </Pressable>
          );
        })}
      </ScrollView>
      {Platform.OS === "ios" ? (
        <View style={{ backgroundColor: theme.surface2, borderRadius: RADIUS.group, borderWidth: 1, borderColor: theme.border, overflow: "hidden" }}>
          <DateTimePicker
            accessibilityLabel={chooseLabel}
            value={value}
            mode="date"
            display="spinner"
            locale={locale}
            minimumDate={minimum}
            maximumDate={maximum}
            themeVariant={scheme === "dark" ? "dark" : "light"}
            onValueChange={(_, d) => onChange(day(d))}
          />
        </View>
      ) : (
        <>
          <Pressable accessibilityRole="button" onPress={() => setAndroidOpen(true)} style={{ minHeight: 48, justifyContent: "center", paddingHorizontal: S.lg, borderRadius: RADIUS.group, borderWidth: 1, borderColor: theme.border, backgroundColor: theme.surface2 }}>
            <Text style={[TYPE.body, { color: theme.accentText }]}>{chooseLabel}</Text>
          </Pressable>
          {androidOpen ? (
            <DateTimePicker
              value={value}
              mode="date"
              minimumDate={minimum}
              maximumDate={maximum}
              onValueChange={(_, d) => {
                setAndroidOpen(false);
                onChange(day(d));
              }}
              onDismiss={() => setAndroidOpen(false)}
            />
          ) : null}
        </>
      )}
    </View>
  );
}
