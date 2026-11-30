import { useCallback, useEffect, useState } from "react";
import { Text } from "react-native";
import type { MessageKey } from "../i18n";
import type { VerifiedMemory } from "../logic/relay";
import { Button, Card, H1, Loading, Meta, Notice, P, Row, Screen, useTheme } from "./components";
import { useApp } from "./context";
import { formatDate, languageName } from "./format";
import { NetworkBanner } from "./NetworkBanner";
import { recipientText } from "./WriteScreen";

export function ReadScreen() {
  const { t, locale, relay } = useApp();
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
    <Screen>
      <H1>{t("read.title")}</H1>
      <NetworkBanner />
      <P muted>{t("read.lead")}</P>
      {error ? (
        <>
          <Notice kind="error">{t("read.error", { message: error })}</Notice>
          <Button label={t("common.retry")} onPress={() => void load()} />
        </>
      ) : null}
      {rejected > 0 ? <Notice kind="warning">{t("read.rejected", { n: rejected })}</Notice> : null}
      {!loading && !error && items.length === 0 ? <P muted>{t("read.empty")}</P> : null}
      {items.map((m) => {
        const b = m.event.body;
        const expanded = open === m.id;
        return (
          <Card key={m.id} onPress={() => setOpen(expanded ? null : m.id)} label={b.content.slice(0, 80)}>
            <Text style={{ color: theme.muted, fontSize: 13, marginBottom: 6 }}>
              {recipientText(t, b.recipient)} · {t(`category.${b.category}` as MessageKey)}
            </Text>
            <Text selectable style={{ color: theme.text, fontSize: 17, lineHeight: 26, fontFamily: "Georgia", marginBottom: 8 }} numberOfLines={expanded ? undefined : 5}>
              {b.content}
            </Text>
            <Text style={{ color: theme.muted, fontSize: 13 }}>
              ✓ {t("read.verified")} · {b.display_name ?? t("common.anonymous")}
            </Text>
            {expanded ? (
              <>
                <Text style={{ height: 10 }} />
                {b.context_note ? <Meta label={t("read.note")} value={b.context_note} /> : null}
                <Meta label={t("read.claimed")} value={formatDate(m.event.created_at, locale)} />
                <Meta label={t("read.language")} value={languageName(b.language, locale)} />
                <Meta label={t("read.authorship")} value={t(`memory.authorship.${b.authorship}` as MessageKey)} />
                <Meta label={t("read.author")} value={m.event.author} mono />
                <Meta label={t("read.id")} value={m.id} mono />
              </>
            ) : null}
          </Card>
        );
      })}
      {loading ? <Loading label={t("common.loading")} /> : null}
      {!loading && more ? (
        <Row>
          <Button kind="secondary" label={t("read.more")} onPress={() => void load(next)} />
        </Row>
      ) : null}
    </Screen>
  );
}
