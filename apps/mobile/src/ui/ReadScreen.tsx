import { useCallback, useEffect, useState } from "react";
import { Linking, Pressable, Text, View } from "react-native";
import * as v2 from "@humanity/protocol/v2";
import type { MessageKey } from "../i18n";
import type { VerifiedMemory } from "../logic/relay";
import { Button, Empty, Icon, Loading, Meta, Notice, P, Screen, confirmAlert, useTheme } from "./components";
import { SettingsStore } from "../logic/settings";
import { hideAuthor, hideMemory, isHidden, loadHidden, reportUrl, type Hidden } from "../logic/hidden";
import { useApp } from "./context";
import { formatDate } from "./format";
import { MemoryView, recipientText } from "./MemoryView";
import { NetworkBanner } from "./NetworkBanner";
import { S, TYPE } from "./theme";

export function ReadScreen() {
  const { t, locale, relay, personalDb } = useApp();
  const [hidden, setHidden] = useState<Hidden>({ memories: [], authors: [] });
  useEffect(() => {
    void loadHidden(new SettingsStore(personalDb)).then(setHidden);
  }, [personalDb]);
  const settings = () => new SettingsStore(personalDb);
  const actions = (m: VerifiedMemory) =>
    confirmAlert(t("read.actions"), undefined, [
      { text: t("read.hideMemory"), onPress: () => void hideMemory(settings(), m.id).then(setHidden) },
      { text: t("read.hideAuthor"), onPress: () => void hideAuthor(settings(), v2.keyIdOf(m.event.author)).then(setHidden) },
      { text: t("read.report"), style: "destructive", onPress: () => void Linking.openURL(reportUrl(m.id, m.event.network)) },
      { text: t("common.cancel"), style: "cancel" },
    ]);
  const theme = useTheme();
  const [items, setItems] = useState<VerifiedMemory[]>([]);
  const [rejected, setRejected] = useState(0);
  const [next, setNext] = useState<string | undefined>(undefined);
  const [more, setMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(null);

  const load = useCallback(
    async (after?: string) => {
      setLoading(true);
      setError(null);
      try {
        const page = await relay.listMemories(after);
        setItems((old) => (after ? [...old, ...page.memories] : page.memories));
        setRejected((n) => (after ? n + page.rejected : page.rejected));
        setNext(page.next);
        setMore(page.more);
      } catch (e) {
        setError((e as Error).message);
      } finally {
        setLoading(false);
      }
    },
    [relay],
  );
  useEffect(() => {
    void load();
  }, [load]);

  return (
    <Screen title={t("read.title")} subtitle={<NetworkBanner />}>
      <P tone="secondary" style={{ marginBottom: S.lg }}>{t("read.lead")}</P>
      {error ? (
        <>
          <Notice kind="error">{t("read.error", { message: error })}</Notice>
          <Button kind="secondary" label={t("common.retry")} onPress={() => void load()} />
        </>
      ) : null}
      {rejected > 0 ? <Notice kind="warning">{t("read.rejected", { n: rejected })}</Notice> : null}
      {!loading && !error && items.length === 0 ? <Empty>{t("read.empty")}</Empty> : null}
      {items.filter((m) => !isHidden(hidden, m.id, v2.keyIdOf(m.event.author))).map((m) => {
        const b = m.event.body;
        const expanded = open === m.id;
        const author = b.display_name ?? t("common.anonymous");
        return (
          <View key={m.id} style={{ borderTopWidth: 1, borderColor: theme.hairline, paddingVertical: S.xl }}>
            <Pressable
              accessibilityRole="button"
              accessibilityState={{ expanded }}
              accessibilityLabel={`${t("read.memoryLabel", { recipient: recipientText(t, b.recipient), category: t(`category.${b.category}` as MessageKey), author })} ${b.content}`}
              accessibilityHint={expanded ? t("read.showLess") : t("read.readMore")}
              onPress={() => setOpen(expanded ? null : m.id)}
            >
              <MemoryView body={b} t={t} locale={locale} date={formatDate(m.event.created_at, locale, false)} verified lines={expanded ? undefined : 6} />
              <View style={{ flexDirection: "row", alignItems: "center", marginTop: S.md, minHeight: 32 }}>
                <Text style={[TYPE.meta, { color: theme.accentText, fontWeight: "600" }]}>{expanded ? t("read.showLess") : t("read.provenance")}</Text>
                <Icon name={expanded ? "chevron-up" : "chevron-down"} size={14} color={theme.accentText} />
              </View>
            </Pressable>
            {expanded ? (
              <View style={{ marginTop: S.md }}>
                {b.context_note ? <Meta label={t("write.note")} value={b.context_note} /> : null}
                <Meta label={t("read.claimed")} value={formatDate(m.event.created_at, locale)} />
                <Meta label={t("read.authorship")} value={t(`memory.authorship.${b.authorship}` as MessageKey)} />
                <Meta label={t("read.author")} value={t("review.keyId", { id: v2.keyIdOf(m.event.author) })} mono />
                <Meta label={t("read.id")} value={m.id} mono />
                <Meta label={t("read.network")} value={m.event.network} />
                <Meta label={t("read.relay")} value={relay.baseUrl} mono />
                <Button kind="plain" label={t("read.actions")} icon="flag-outline" onPress={() => actions(m)} full={false} />
              </View>
            ) : null}
          </View>
        );
      })}
      {loading ? <Loading label={t("common.loading")} /> : null}
      {!loading && more ? <Button kind="secondary" label={t("read.more")} onPress={() => void load(next)} /> : null}
    </Screen>
  );
}
