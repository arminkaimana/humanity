import { useEffect, useMemo, useState } from "react";
import { AppState, Linking, Pressable, StyleSheet, Text, View, useColorScheme } from "react-native";
import { SafeAreaProvider, SafeAreaView } from "react-native-safe-area-context";
import { StatusBar } from "expo-status-bar";
import { useFonts } from "expo-font";
import Ionicons from "@expo/vector-icons/Ionicons";
import { ThemeContext, useTheme, type IconName } from "./src/ui/components";
import { AppProvider, useApp } from "./src/ui/context";
import { NavContext, type Nav, type NoteSeed, type Tab } from "./src/ui/nav";
import { clearSharedPayloads, getSharedPayloads } from "expo-sharing";
import { DARK, FONT_FILES, LIGHT, S, TYPE } from "./src/ui/theme";
import { NotesScreen } from "./src/ui/NotesScreen";
import { ChatsScreen } from "./src/ui/ChatsScreen";
import { onNotificationTapped } from "./src/platform/notify";
import { WriteScreen } from "./src/ui/WriteScreen";
import { ReadScreen } from "./src/ui/ReadScreen";
import { GuardianScreen } from "./src/ui/GuardianScreen";
import { SettingsScreen } from "./src/ui/SettingsScreen";
import type { MessageKey } from "./src/i18n";

const TABS: { id: Tab; label: MessageKey; icon: IconName; active: IconName }[] = [
  { id: "chats", label: "tab.chats", icon: "chatbubbles-outline", active: "chatbubbles" },
  { id: "notes", label: "tab.notes", icon: "lock-closed-outline", active: "lock-closed" },
  { id: "write", label: "tab.write", icon: "create-outline", active: "create" },
  { id: "read", label: "tab.read", icon: "library-outline", active: "library" },
  { id: "guardian", label: "tab.guardian", icon: "shield-checkmark-outline", active: "shield-checkmark" },
  { id: "settings", label: "tab.settings", icon: "settings-outline", active: "settings" },
];

function Shell() {
  const { t } = useApp();
  const theme = useTheme();
  const [tab, setTab] = useState<Tab>("chats");
  const [noteSeed, setNoteSeed] = useState<NoteSeed | null>(null);
  const [letterRef, setLetterRef] = useState<string | null>(null);
  const [contactRef, setContactRef] = useState<string | null>(null);
  const [letterSeed, setLetterSeed] = useState<string | null>(null);
  const [chatRef, setChatRef] = useState<string | null>(null);
  const nav = useMemo<Nav>(
    () => ({ tab, go: setTab, noteSeed, setNoteSeed, letterRef, setLetterRef, letterSeed, setLetterSeed, contactRef, setContactRef, chatRef, setChatRef }),
    [tab, noteSeed, letterRef, letterSeed, contactRef, chatRef],
  );

  // A tapped notification opens its chat, or the letters.
  useEffect(
    () =>
      onNotificationTapped((data) => {
        if (typeof data.chat === "string") {
          setChatRef(data.chat);
          setTab("chats");
        } else if (data.tab === "notes") setTab("notes");
      }),
    [],
  );

  // A letter link (humanity://letter/{id}#{code}, HIP-0002) opens the letter in Notes › Letters. Nothing is fetched
  // until the person confirms there.
  useEffect(() => {
    const take = (url: string | null | undefined) => {
      if (!url) return;
      if (/^humanity:\/\/contact\//i.test(url)) {
        setContactRef(url);
        setTab("chats");
        return;
      }
      if (!/^humanity:\/\/letter\//i.test(url)) return;
      setLetterRef(url);
      setTab("notes");
    };
    Linking.getInitialURL().then(take, () => {});
    const sub = Linking.addEventListener("url", (e) => take(e.url));
    return () => sub.remove();
  }, []);

  // Text or a link shared from another app's share menu opens as a new private note (SPECIFICATION Section 9). Only
  // the raw payload is read: expo-sharing's useIncomingShare would also "resolve" a shared link by fetching the page,
  // which nobody asked for, so it is not used.
  useEffect(() => {
    const take = () => {
      let payloads: ReturnType<typeof getSharedPayloads> = [];
      try {
        payloads = getSharedPayloads();
      } catch {
        return; // Expo Go and builds without the share extension.
      }
      if (payloads.length === 0) return;
      const text = payloads
        .filter((p) => p.shareType === "text" || p.shareType === "url")
        .map((p) => p.value.trim())
        .filter(Boolean)
        .join("\n\n");
      clearSharedPayloads();
      if (text) {
        setNoteSeed({ text, from: "share" });
        setTab("notes");
      }
    };
    take();
    const sub = AppState.addEventListener("change", (state) => state === "active" && take());
    return () => sub.remove();
  }, []);
  return (
    <NavContext.Provider value={nav}>
      <SafeAreaView style={{ flex: 1, backgroundColor: theme.bg }} edges={["top", "left", "right"]}>
        {/* Every tab stays mounted, so a draft, an open note or signing in progress survives switching tabs. */}
        <View style={{ flex: 1, display: tab === "chats" ? "flex" : "none" }}>
          <ChatsScreen />
        </View>
        <View style={{ flex: 1, display: tab === "notes" ? "flex" : "none" }}>
          <NotesScreen />
        </View>
        <View style={{ flex: 1, display: tab === "write" ? "flex" : "none" }}>
          <WriteScreen />
        </View>
        <View style={{ flex: 1, display: tab === "read" ? "flex" : "none" }}>
          <ReadScreen />
        </View>
        <View style={{ flex: 1, display: tab === "guardian" ? "flex" : "none" }}>
          <GuardianScreen />
        </View>
        <View style={{ flex: 1, display: tab === "settings" ? "flex" : "none" }}>
          <SettingsScreen />
        </View>
      </SafeAreaView>
      <SafeAreaView edges={["bottom"]} style={{ backgroundColor: theme.surface2, borderTopWidth: StyleSheet.hairlineWidth, borderColor: theme.hairline }}>
        <View accessibilityRole="tablist" style={{ flexDirection: "row" }}>
          {TABS.map((x) => {
            const on = x.id === tab;
            return (
              <Pressable key={x.id} accessibilityRole="tab" accessibilityState={{ selected: on }} accessibilityLabel={t(x.label)} onPress={() => setTab(x.id)} style={{ flex: 1, minHeight: 56, alignItems: "center", justifyContent: "center", paddingTop: S.sm, paddingBottom: S.xs }}>
                <Ionicons name={on ? x.active : x.icon} size={24} color={on ? theme.text : theme.text3} />
                <Text maxFontSizeMultiplier={1.4} numberOfLines={1} style={[TYPE.meta, { fontSize: 11, lineHeight: 14, marginTop: 2, color: on ? theme.text : theme.text3, fontWeight: on ? "600" : "400" }]}>
                  {t(x.label)}
                </Text>
                <View style={{ height: 2, width: 18, marginTop: 3, borderRadius: 1, backgroundColor: on ? theme.accent : "transparent" }} />
              </Pressable>
            );
          })}
        </View>
      </SafeAreaView>
    </NavContext.Provider>
  );
}

function Splash({ error }: { error: string | null }) {
  const theme = useTheme();
  return (
    <View style={{ flex: 1, backgroundColor: theme.bg, alignItems: "center", justifyContent: "center", padding: S.xl }}>
      <Text style={[TYPE.title, { color: theme.text, letterSpacing: 8 }]}>HUMANITY</Text>
      <View style={{ width: 24, height: 1, backgroundColor: theme.accent, marginTop: S.lg }} />
      {error ? <Text style={{ color: theme.danger, marginTop: S.lg, textAlign: "center" }}>{error}</Text> : null}
    </View>
  );
}

export default function App() {
  const scheme = useColorScheme();
  const theme = scheme === "light" ? LIGHT : DARK;
  // Bundled fonts load in milliseconds; if loading fails the text falls back to the system font rather than blocking.
  const [fontsLoaded, fontError] = useFonts(FONT_FILES);
  if (!fontsLoaded && !fontError) return <View style={{ flex: 1, backgroundColor: theme.bg }} />;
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
