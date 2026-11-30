import { useCallback, useEffect, useRef, useState } from "react";
import { Alert, Text, View } from "react-native";
import * as v2 from "@humanity/protocol/v2";
import type { MessageKey, Translate } from "../i18n";
import { CATEGORIES, LANGUAGES, checkDraft, codePoints, emptyDraft, memoryBody, memoryDifficulty, normalizeText, signMemory, type Draft, type DraftProblem } from "../logic/compose";
import { KNOWN_REFUSALS, WITHDRAWAL_WINDOW_HOURS, isHeld, type HeldMemory } from "../logic/held";
import type { RelayInfo } from "../logic/relay";
import { deviceKey, shareTextFile } from "../platform/device";
import { Button, Card, Check, Chips, Choices, Field, H1, H2, Loading, Meta, Notice, P, Row, Screen, useTheme } from "./components";
import { useApp } from "./context";
import { formatDate, languageName } from "./format";
import { NetworkBanner } from "./NetworkBanner";

type KeyChoice = "fresh" | "device";

export function recipientText(t: Translate, r: v2.MemoryBody["recipient"]): string {
  return r.type === "future_year" ? t("recipient.future_year", { year: r.year ?? "" }) : t(`recipient.${r.type}` as MessageKey);
}

export function explainRefusal(t: Translate, code: string, message: string): string {
  return (KNOWN_REFUSALS as readonly string[]).includes(code) ? t(`error.${code}` as MessageKey) : message || code;
}

export function WriteScreen() {
  const { t, held } = useApp();
  const [view, setView] = useState<"write" | "held">("write");
  const [count, setCount] = useState(0);
  const refreshCount = useCallback(() => {
    held.list().then((l) => setCount(l.filter((m) => m.state === "held").length), () => setCount(0));
  }, [held]);
  useEffect(refreshCount, [refreshCount, view]);
  return (
    <View style={{ flex: 1 }}>
      <SubTabs
        value={view}
        onChange={setView}
        options={[
          { value: "write", label: t("write.title") },
          { value: "held", label: `${t("held.title")}${count ? ` (${count})` : ""}` },
        ]}
      />
      {view === "write" ? <Compose onHeld={() => setView("held")} /> : <HeldList onChange={refreshCount} />}
    </View>
  );
}

function SubTabs<T extends string>({ value, onChange, options }: { value: T; onChange: (v: T) => void; options: { value: T; label: string }[] }) {
  const theme = useTheme();
  return (
    <View accessibilityRole="tablist" style={{ flexDirection: "row", backgroundColor: theme.bg, borderBottomWidth: 1, borderColor: theme.border }}>
      {options.map((o) => {
        const on = o.value === value;
        return (
          <Text
            key={o.value}
            accessibilityRole="tab"
            accessibilityState={{ selected: on }}
            onPress={() => onChange(o.value)}
            style={{ flex: 1, textAlign: "center", paddingVertical: 14, fontSize: 15, fontWeight: on ? "700" : "400", color: on ? theme.text : theme.muted, borderBottomWidth: 3, borderColor: on ? theme.accent : "transparent" }}
          >
            {o.label}
          </Text>
        );
      })}
    </View>
  );
}

function Compose({ onHeld }: { onHeld: () => void }) {
  const { t, locale, info, reloadInfo } = useApp();
  const year = new Date().getUTCFullYear();
  const [draft, setDraft] = useState<Draft>(() => emptyDraft(locale));
  const [keyChoice, setKeyChoice] = useState<KeyChoice>("fresh");
  const [showProblems, setShowProblems] = useState(false);
  const [review, setReview] = useState<{ body: v2.MemoryBody; key: v2.KeyPair } | null>(null);
  const set = (patch: Partial<Draft>) => setDraft((d) => ({ ...d, ...patch }));

  if (info.state === "loading")
    return (
      <Screen>
        <Loading label={t("common.loading")} />
      </Screen>
    );
  if (info.state === "error")
    return (
      <Screen>
        <H1>{t("write.title")}</H1>
        <Notice kind="error">{t("write.relayUnavailable", { message: info.error })}</Notice>
        <Button label={t("common.retry")} onPress={reloadInfo} />
      </Screen>
    );

  if (review) return <Review info={info.value} body={review.body} keyPair={review.key} onEdit={() => setReview(null)} onHeld={() => (setReview(null), setDraft(emptyDraft(locale)), onHeld())} />;

  const problems = checkDraft(draft, year);
  const show = (p: DraftProblem) => (showProblems || p === "too_long" || p === "too_large") && problems.includes(p);
  const err = (...ps: DraftProblem[]) => {
    const p = ps.find(show);
    return p ? t(`problem.${p}` as MessageKey) : null;
  };
  const recipientValue = draft.recipient.type;

  const goReview = async () => {
    if (problems.length > 0) return setShowProblems(true);
    const key = keyChoice === "device" ? await deviceKey() : v2.generateKeyPair();
    setReview({ body: memoryBody(draft), key });
  };

  return (
    <Screen>
      <H1>{t("write.title")}</H1>
      <NetworkBanner />
      <P>{t("write.lead", { hours: WITHDRAWAL_WINDOW_HOURS })}</P>
      <P muted small>
        {t("write.notNotes")}
      </P>
      <Field label={t("write.content")} help={`${t("write.contentHelp")} ${t("write.counter", { n: codePoints(normalizeText(draft.content)) })}`} value={draft.content} onChangeText={(content) => set({ content })} multiline error={err("too_short", "too_long", "too_large")} />
      <Chips label={t("write.language")} value={draft.language} onChange={(language) => set({ language })} options={[...new Set([draft.language, ...LANGUAGES])].map((l) => ({ value: l, label: languageName(l, locale) }))} />
      <Choices
        label={t("write.recipient")}
        value={recipientValue}
        onChange={(type) => set({ recipient: type === "future_year" ? { type, year: draft.recipient.type === "future_year" ? draft.recipient.year : String(year + 50) } : { type } })}
        options={[
          { value: "next_generation", label: t("recipient.next_generation") },
          { value: "all_future_generations", label: t("recipient.all_future_generations") },
          { value: "future_year", label: t("write.recipient.custom") },
        ]}
      />
      {draft.recipient.type === "future_year" ? <Field label={t("write.year")} keyboardType="number-pad" value={draft.recipient.year} onChangeText={(y) => set({ recipient: { type: "future_year", year: y } })} maxLength={5} error={err("year_invalid", "year_not_future")} /> : null}
      <Chips label={t("write.category")} value={draft.category} onChange={(category) => set({ category })} options={CATEGORIES.map((c) => ({ value: c, label: t(`category.${c}` as MessageKey) }))} />
      <Choices
        label={t("write.identity")}
        value={draft.identity}
        onChange={(identity) => set({ identity })}
        options={(["anonymous", "pseudonym", "self_declared_name"] as const).map((i) => ({ value: i, label: t(`write.identity.${i}` as MessageKey) }))}
      />
      {draft.identity !== "anonymous" ? <Field label={t("write.name")} value={draft.name} onChangeText={(name) => set({ name })} maxLength={64} error={err("name_required", "name_too_long")} /> : null}
      <Field label={`${t("write.note")} ${t("common.optional")}`} help={t("write.noteHelp")} value={draft.note} onChangeText={(note) => set({ note })} multiline error={err("note_too_long")} />
      <Choices
        label={t("write.authorship")}
        value={draft.authorship}
        onChange={(authorship) => set({ authorship })}
        options={(["human", "ai_assisted", "undisclosed"] as const).map((a) => ({ value: a, label: t(`write.authorship.${a}` as MessageKey) }))}
      />
      <Choices
        label={t("write.key")}
        value={keyChoice}
        onChange={setKeyChoice}
        options={[
          { value: "fresh", label: t("write.key.fresh") },
          { value: "device", label: t("write.key.device") },
        ]}
      />
      <Row>
        <Button label={t("write.review")} onPress={() => void goReview()} />
      </Row>
    </Screen>
  );
}

function Review({ info, body, keyPair, onEdit, onHeld }: { info: RelayInfo; body: v2.MemoryBody; keyPair: v2.KeyPair; onEdit: () => void; onHeld: () => void }) {
  const { t, locale, held } = useApp();
  const theme = useTheme();
  const [checks, setChecks] = useState([false, false, false, false]);
  const [attempts, setAttempts] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const abort = useRef({ aborted: false });
  const difficulty = memoryDifficulty(info.min_difficulty);
  const all = checks.every(Boolean);
  useEffect(() => () => void (abort.current.aborted = true), []);

  const sign = async () => {
    abort.current = { aborted: false };
    setError(null);
    setAttempts(0);
    try {
      const { signed } = await signMemory(info.network, body, keyPair, difficulty, { onProgress: setAttempts, signal: abort.current });
      await held.hold(signed, info.network);
      onHeld();
    } catch (e) {
      if (!abort.current.aborted) setError((e as Error).message);
      setAttempts(null);
    }
  };

  return (
    <Screen>
      <H1>{t("review.title")}</H1>
      <NetworkBanner />
      <P>{t("review.lead")}</P>
      <Card>
        <Text selectable style={{ color: theme.text, fontSize: 18, lineHeight: 27, marginBottom: 14, fontFamily: "Georgia" }}>
          {body.content}
        </Text>
        <Meta label={t("read.to")} value={recipientText(t, body.recipient)} />
        <Meta label={t("read.category")} value={t(`category.${body.category}` as MessageKey)} />
        <Meta label={t("read.language")} value={languageName(body.language, locale)} />
        <Meta label={t("write.identity")} value={body.display_name ?? t("common.anonymous")} />
        {body.context_note ? <Meta label={t("read.note")} value={body.context_note} /> : null}
        <Meta label={t("read.authorship")} value={t(`memory.authorship.${body.authorship}` as MessageKey)} />
        <Meta label={t("review.authorKey")} value={keyPair.publicKey} mono />
        <Meta label={t("review.claimed")} value={formatDate(new Date().toISOString(), locale)} />
        <Meta label={t("review.network")} value={info.network} />
        <Meta label={t("review.difficulty")} value={t("review.difficultyValue", { bits: difficulty })} />
      </Card>
      <H2>{t("review.understand")}</H2>
      {(["review.c1", "review.c2", "review.c3", "review.c4"] as const).map((k, i) => (
        <Check key={k} label={t(k)} checked={checks[i]!} onChange={(v) => setChecks((c) => c.map((x, j) => (j === i ? v : x)))} />
      ))}
      <View style={{ height: 12 }} />
      {error ? <Notice kind="error">{t("common.error", { message: error })}</Notice> : null}
      {attempts !== null ? (
        <>
          <Loading label={t("review.signing", { n: attempts })} />
          <Button kind="secondary" label={t("review.stop")} onPress={() => (abort.current.aborted = true)} />
        </>
      ) : (
        <Row>
          <Button label={t("review.sign", { hours: WITHDRAWAL_WINDOW_HOURS })} disabled={!all} onPress={() => void sign()} />
          <Button kind="secondary" label={t("review.edit")} onPress={onEdit} />
        </Row>
      )}
    </Screen>
  );
}

function HeldList({ onChange }: { onChange: () => void }) {
  const { t, locale, held, relay } = useApp();
  const theme = useTheme();
  const [items, setItems] = useState<HeldMemory[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [, setTick] = useState(0);
  const reload = useCallback(() => {
    held.list().then(setItems, () => setItems([]));
    onChange();
  }, [held, onChange]);
  useEffect(() => {
    held.list().then(setItems, () => setItems([]));
    const timer = setInterval(() => setTick((n) => n + 1), 30_000);
    return () => clearInterval(timer);
  }, [held]);

  const send = async (m: HeldMemory, early: boolean) => {
    setBusy(m.id);
    try {
      await held.publish(m.id, relay, { early });
    } finally {
      setBusy(null);
      reload();
    }
  };
  const publish = (m: HeldMemory) => {
    if (!isHeld(m, new Date())) return void send(m, false);
    Alert.alert(t("held.publishNowTitle"), t("held.publishNowConfirm"), [
      { text: t("common.cancel"), style: "cancel" },
      { text: t("held.publishNow"), style: "destructive", onPress: () => void send(m, true) },
    ]);
  };
  const remove = (m: HeldMemory) =>
    Alert.alert(t("held.deleteConfirm"), undefined, [
      { text: t("common.cancel"), style: "cancel" },
      { text: t("common.delete"), style: "destructive", onPress: () => void held.remove(m.id).then(reload) },
    ]);

  return (
    <Screen>
      <H1>{t("held.title")}</H1>
      <NetworkBanner />
      <P>{t("held.lead", { hours: WITHDRAWAL_WINDOW_HOURS })}</P>
      {items.length === 0 ? <P muted>{t("held.empty")}</P> : null}
      {items.map((m) => {
        const waiting = isHeld(m, new Date());
        const status =
          m.state === "published"
            ? t("held.published", { relay: m.relay ?? "" })
            : m.state === "refused"
              ? t("held.refused", { message: explainRefusal(t, m.result?.code ?? "", m.result?.message ?? "") })
              : waiting
                ? t("held.held", { date: formatDate(m.hold_until, locale) })
                : t("held.ready");
        return (
          <Card key={m.id}>
            <Text style={{ color: theme.text, fontWeight: "700", marginBottom: 6 }}>{status}</Text>
            <Text style={{ color: theme.text, fontSize: 16, lineHeight: 23, marginBottom: 8 }} numberOfLines={6}>
              {m.signed.event.body.content}
            </Text>
            <Text style={{ color: theme.muted, fontSize: 13, marginBottom: 8 }}>
              {m.network} · {m.id.slice(0, 16)}…
            </Text>
            {m.state === "held" && m.result ? <Notice kind="warning">{explainRefusal(t, m.result.code, m.result.message)}</Notice> : null}
            {busy === m.id ? <Loading label={t("held.sending")} /> : null}
            <Row>
              {m.state === "held" ? <Button kind={waiting ? "secondary" : "primary"} label={waiting ? t("held.publishNow") : t("held.publish")} disabled={busy !== null} onPress={() => publish(m)} /> : null}
              <Button kind="secondary" label={t("held.share")} onPress={() => void shareTextFile(`humanity-memory-${m.id.slice(0, 12)}.json`, JSON.stringify(m.signed, null, 2) + "\n", "application/json")} />
              <Button kind="danger" label={t("common.delete")} onPress={() => remove(m)} />
            </Row>
          </Card>
        );
      })}
    </Screen>
  );
}
