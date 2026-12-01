import { useState } from "react";
import { Pressable, Text, View } from "react-native";
import { isTestNetwork } from "../logic/relay";
import { Icon, useTheme } from "./components";
import { useApp } from "./context";
import { S, TYPE } from "./theme";

/**
 * Which network the app reads from and publishes to. Compact but always visible on screens that read or publish;
 * a tap shows the full explanation. Test networks are labeled as such.
 */
export function NetworkBanner() {
  const { info, t } = useApp();
  const theme = useTheme();
  const [open, setOpen] = useState(false);
  if (info.state !== "ok") return null;
  const n = info.value.network;
  const test = isTestNetwork(n);
  const label = t(test ? "net.badge" : "net.badgePublic");
  const full = t(test ? "net.test" : "net.public", { network: n });
  return (
    <View style={{ marginBottom: S.lg, alignItems: "flex-start" }}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${label}: ${n}`}
        accessibilityHint={t("net.more")}
        accessibilityState={{ expanded: open }}
        onPress={() => setOpen((o) => !o)}
        style={{ flexDirection: "row", alignItems: "center", backgroundColor: theme.bannerBg, borderWidth: theme.dark ? 1 : 0, borderColor: theme.border, borderRadius: 14, minHeight: 32, paddingHorizontal: S.md, paddingVertical: S.xs }}
      >
        <Icon name={test ? "flask-outline" : "globe-outline"} size={15} color={theme.bannerLabel} />
        {/* No tabular figures here: Android mis-measures bold text with font variants and cuts the second word. */}
        <Text numberOfLines={1} style={{ fontSize: 13, lineHeight: 18, color: theme.bannerLabel, fontWeight: "700", marginLeft: 6 }}>
          {label.toLocaleUpperCase()}
        </Text>
        <Text style={[TYPE.meta, { color: theme.bannerText, marginLeft: 6, flexShrink: 1 }]} numberOfLines={1}>
          {n}
        </Text>
        <View style={{ marginLeft: 6 }}>
          <Icon name={open ? "chevron-up" : "chevron-down"} size={13} color={theme.bannerText} />
        </View>
      </Pressable>
      {open ? <Text style={[TYPE.secondary, { color: theme.text2, marginTop: S.sm }]}>{full}</Text> : null}
    </View>
  );
}
