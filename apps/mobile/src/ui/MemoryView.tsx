import type { ReactNode } from "react";
import { Text, View } from "react-native";
import type * as v2 from "@humanity/protocol/v2";
import type { MessageKey, Translate } from "../i18n";
import { Icon, useTheme } from "./components";
import { languageName } from "./format";
import { S, TYPE, directionOf } from "./theme";

export function recipientText(t: Translate, r: v2.MemoryBody["recipient"]): string {
  return r.type === "future_year" ? t("recipient.future_year", { year: r.year ?? "" }) : t(`recipient.${r.type}` as MessageKey);
}

/**
 * A memory set like a catalogue entry, not a post: a provenance line, the text in the reading serif, a short gold
 * rule and a colophon. No box, no counts, no avatars.
 */
export function MemoryView({ body, t, locale, date, verified, lines, footer }: { body: v2.MemoryBody; t: Translate; locale: string; date?: string; verified?: boolean; lines?: number; footer?: ReactNode }) {
  const theme = useTheme();
  const dir = directionOf(body.language);
  const provenance = [recipientText(t, body.recipient), t(`category.${body.category}` as MessageKey), languageName(body.language, locale), date].filter(Boolean).join("  ·  ");
  return (
    <View>
      <Text style={[TYPE.meta, { color: theme.text3, marginBottom: S.md }]}>{provenance}</Text>
      <Text selectable numberOfLines={lines} style={[TYPE.memory, { color: theme.text, writingDirection: dir, textAlign: dir === "rtl" ? "right" : "left" }]}>
        {body.content}
      </Text>
      <View style={{ width: 24, height: 1, backgroundColor: theme.accent, marginTop: S.lg, marginBottom: S.md, alignSelf: dir === "rtl" ? "flex-end" : "flex-start" }} />
      <View style={{ flexDirection: dir === "rtl" ? "row-reverse" : "row", alignItems: "center", flexWrap: "wrap" }}>
        <Text style={[TYPE.secondary, { color: theme.text2 }]}>{body.display_name ?? t("common.anonymous")}</Text>
        {verified ? (
          <View style={{ flexDirection: "row", alignItems: "center", marginHorizontal: S.md }}>
            <Icon name="checkmark-circle-outline" size={15} color={theme.text3} />
            <Text style={[TYPE.meta, { color: theme.text3, marginLeft: 4 }]}>{t("read.verifiedShort")}</Text>
          </View>
        ) : null}
      </View>
      {footer}
    </View>
  );
}
