import { useState } from "react";
import { Pressable, Text, View, useColorScheme } from "react-native";
import { SafeAreaProvider, SafeAreaView } from "react-native-safe-area-context";
import { StatusBar } from "expo-status-bar";
import { ThemeContext, useTheme } from "./src/ui/components";
import { AppProvider, useApp } from "./src/ui/context";
import { DARK, LIGHT } from "./src/ui/theme";
import { NotesScreen } from "./src/ui/NotesScreen";
import { WriteScreen } from "./src/ui/WriteScreen";
import { ReadScreen } from "./src/ui/ReadScreen";
import { GuardianScreen } from "./src/ui/GuardianScreen";
import { SettingsScreen } from "./src/ui/SettingsScreen";
import type { MessageKey } from "./src/i18n";

type Tab = "notes" | "write" | "read" | "guardian" | "settings";
const TABS: { id: Tab; label: MessageKey }[] = [
  { id: "notes", label: "tab.notes" },
  { id: "write", label: "tab.write" },
  { id: "read", label: "tab.read" },
  { id: "guardian", label: "tab.guardian" },
  { id: "settings", label: "tab.settings" },
];

function Shell() {
  const { t } = useApp();
  const theme = useTheme();
  const [tab, setTab] = useState<Tab>("notes");
  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: theme.bg }} edges={["top", "left", "right", "bottom"]}>
      <View style={{ flex: 1 }}>
        {tab === "notes" ? <NotesScreen /> : tab === "write" ? <WriteScreen /> : tab === "read" ? <ReadScreen /> : tab === "guardian" ? <GuardianScreen /> : <SettingsScreen />}
      </View>
      <View accessibilityRole="tablist" style={{ flexDirection: "row", borderTopWidth: 1, borderColor: theme.border, backgroundColor: theme.surface }}>
        {TABS.map((x) => {
          const on = x.id === tab;
          return (
            <Pressable key={x.id} accessibilityRole="tab" accessibilityState={{ selected: on }} accessibilityLabel={t(x.label)} onPress={() => setTab(x.id)} style={{ flex: 1, minHeight: 52, alignItems: "center", justifyContent: "center", borderTopWidth: 3, borderColor: on ? theme.accent : "transparent" }}>
              <Text numberOfLines={1} adjustsFontSizeToFit style={{ color: on ? theme.text : theme.muted, fontSize: 13, fontWeight: on ? "700" : "400" }}>
                {t(x.label)}
              </Text>
            </Pressable>
          );
        })}
      </View>
    </SafeAreaView>
  );
}

function Splash({ error }: { error: string | null }) {
  const theme = useTheme();
  return (
    <View style={{ flex: 1, backgroundColor: theme.bg, alignItems: "center", justifyContent: "center", padding: 24 }}>
      <Text style={{ color: theme.text, fontSize: 26, letterSpacing: 6, fontFamily: "Georgia" }}>HUMANITY</Text>
      {error ? <Text style={{ color: theme.danger, marginTop: 16, textAlign: "center" }}>{error}</Text> : null}
    </View>
  );
}

export default function App() {
  const scheme = useColorScheme();
  const theme = scheme === "light" ? LIGHT : DARK;
  return (
    <SafeAreaProvider>
      <ThemeContext.Provider value={theme}>
        <StatusBar style={theme.dark ? "light" : "dark"} />
        <AppProvider splash={(error) => <Splash error={error} />}>
          <Shell />
        </AppProvider>
      </ThemeContext.Provider>
    </SafeAreaProvider>
  );
}
