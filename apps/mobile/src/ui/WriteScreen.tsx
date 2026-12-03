import { useCallback, useEffect, useRef, useState } from "react";
import { AccessibilityInfo, ScrollView, Text, TextInput, View, type ScrollViewInstance } from "react-native";
import * as Haptics from "expo-haptics";
import * as v2 from "@humanity/protocol/v2";
import type { MessageKey, Translate } from "../i18n";
import { CATEGORIES, LANGUAGES, checkDraft, codePoints, emptyDraft, memoryBody, memoryDifficulty, normalizeText, signMemory, type Draft, type DraftProblem } from "../logic/compose";
import { KNOWN_REFUSALS, WITHDRAWAL_WINDOW_HOURS, isHeld, type HeldMemory } from "../logic/held";
import type { RelayInfo } from "../logic/relay";
import { deviceKey, shareTextFile } from "../platform/device";
import { Button, Check, Field, Group, Icon, Loading, Meta, Notice, Options, P, PickerSheet, Row, Screen, Sheet, useTheme, confirmAlert } from "./components";
import { useApp } from "./context";
import { formatDate, languageName } from "./format";
import { MemoryView } from "./MemoryView";
import { NetworkBanner } from "./NetworkBanner";
import { useNav } from "./nav";
import { RADIUS, S, TYPE, directionOf } from "./theme";

export { recipientText } from "./MemoryView";

type KeyChoice = "fresh" | "device";
const STEP_KEYS: MessageKey[] = ["write.step.message", "write.step.signature", "write.step.details", "review.title"];
const STEP_PROBLEMS: DraftProblem[][] = [["too_short", "too_long", "too_large", "year_invalid", "year_not_future", "language_invalid"], ["name_required", "name_too_long"], ["note_too_long"], []];

export function explainRefusal(t: Translate, code: string, message: string): string {
  return (KNOWN_REFUSALS as readonly string[]).includes(code) ? t(`error.${code}` as MessageKey) : message || code;
}

const hoursLeft = (m: HeldMemory) => Math.max(1, Math.ceil((Date.parse(m.hold_until) - Date.now()) / 3_600_000));

function success() {
  Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => undefined);
}

export function statusOf(t: Translate, m: HeldMemory, locale: string): string {
  if (m.state === "published") return t("held.publishedOn", { date: formatDate(m.result?.at ?? m.created_at, locale) });
  if (m.state === "refused") return t("held.refused", { message: explainRefusal(t, m.result?.code ?? "", m.result?.message ?? "") });
  if (isHeld(m, new Date())) return t("held.left", { hours: hoursLeft(m), date: formatDate(m.hold_until, locale) });
  return t("held.ready");
}

export function WriteScreen() {
  const { t, locale, held, info, reloadInfo } = useApp();
  const { tab } = useNav();
  const [draft, setDraft] = useState<Draft | null>(null);
  const [keyChoice, setKeyChoice] = useState<KeyChoice>("fresh");
  const [flowOpen, setFlowOpen] = useState(false);
  const [items, setItems] = useState<HeldMemory[]>([]);
  const [detail, setDetail] = useState<HeldMemory | null>(null);
  const [, setTick] = useState(0);

  const reload = useCallback(() => {
    held.list().then(setItems, () => setItems([]));
  }, [held]);
  useEffect(() => {
    if (tab === "write") reload();
  }, [tab, reload]);
  useEffect(() => {
    const timer = setInterval(() => setTick((n) => n + 1), 60_000);
    return () => clearInterval(timer);
  }, []);

  const start = () => {
    if (!draft) setDraft(emptyDraft(locale));
    setFlowOpen(true);
  };
  const hasDraft = draft !== null && normalizeText(draft.content).length > 0;

  return (
    <>
      <Screen title={t("write.title")} subtitle={<NetworkBanner />}>
        <P tone="secondary">{t("write.landingLead", { hours: WITHDRAWAL_WINDOW_HOURS })}</P>
        <View style={{ height: S.md }} />
        {info.state === "error" ? (
          <>
            <Notice kind="error">{t("write.relayUnavailable", { message: info.error })}</Notice>
            <Button kind="secondary" label={t("common.retry")} onPress={reloadInfo} />
          </>
        ) : (
          <Button label={hasDraft ? t("write.continueDraft") : t("write.start")} icon="create-outline" onPress={start} disabled={info.state !== "ok"} />
        )}
        {items.length > 0 ? (
          <Group label={t("held.section")}>
            {items.map((m) => (
              <Row key={m.id} label={m.signed.event.body.content.split("\n")[0]!.slice(0, 80)} detail={statusOf(t, m, locale)} chevron onPress={() => setDetail(m)} />
            ))}
          </Group>
        ) : null}
      </Screen>
      {flowOpen && draft && info.state === "ok" ? (
        <WriteFlow
          info={info.value}
          draft={draft}
          setDraft={setDraft}
          keyChoice={keyChoice}
          setKeyChoice={setKeyChoice}
          onClose={() => setFlowOpen(false)}
          onHeld={() => {
            setFlowOpen(false);
            setDraft(null);
            reload();
          }}
        />
      ) : null}
      {detail ? (
        <HeldDetail
          memory={detail}
          onClose={() => {
            setDetail(null);
            reload();
          }}
        />
      ) : null}
    </>
  );
}

function StepLabel({ n }: { n: number }) {
  const { t } = useApp();
  const theme = useTheme();
  return <Text style={[TYPE.label, { color: theme.text3, marginBottom: S.xs }]}>{t("write.step", { n: n + 1, total: 4 })}</Text>;
}

function WriteFlow({ info, draft, setDraft, keyChoice, setKeyChoice, onClose, onHeld }: { info: RelayInfo; draft: Draft; setDraft: (d: Draft | null) => void; keyChoice: KeyChoice; setKeyChoice: (k: KeyChoice) => void; onClose: () => void; onHeld: () => void }) {
  const { t, locale } = useApp();
  const nav = useNav();
  const theme = useTheme();
  const year = new Date().getUTCFullYear();
  const [step, setStep] = useState(0);
  const [tried, setTried] = useState<boolean[]>([false, false, false, false]);
  const [langOpen, setLangOpen] = useState(false);
  const [key, setKey] = useState<v2.KeyPair | null>(null);
  const scroll = useRef<ScrollViewInstance>(null);
  const set = (patch: Partial<Draft>) => setDraft({ ...draft, ...patch });

  const problems = checkDraft(draft, year);
  const stepProblems = problems.filter((p) => STEP_PROBLEMS[step]!.includes(p));
  const err = (...ps: DraftProblem[]) => {
    const p = ps.find((x) => problems.includes(x) && (tried[step] || x === "too_long" || x === "too_large"));
    return p ? t(`problem.${p}` as MessageKey) : null;
  };

  const goTo = (n: number) => {
    setStep(n);
    scroll.current?.scrollTo({ y: 0, animated: false });
  };
  const next = async () => {
    if (stepProblems.length > 0) {
      setTried((a) => a.map((x, i) => (i === step ? true : x)));
      return;
    }
    if (step === 2) setKey(keyChoice === "device" ? await deviceKey() : v2.generateKeyPair());
    goTo(step + 1);
  };
  const keepPrivate = () => {
    nav.setNoteSeed({ text: draft.content, from: "write" });
    setDraft(null);
    onClose();
    nav.go("notes");
  };

  return (
    <Sheet visible onClose={onClose} title={t(STEP_KEYS[step]!)} closeLabel={t("common.close")}>
      <ScrollView ref={scroll} contentContainerStyle={{ padding: S.lg, paddingBottom: S.xxxl }} keyboardShouldPersistTaps="handled">
        <StepLabel n={step} />
        {step === 0 ? (
          <>
            <View style={{ flexDirection: "row", alignItems: "center", marginBottom: S.lg }}>
              <Icon name="globe-outline" size={15} color={theme.text2} />
              <Text style={[TYPE.secondary, { color: theme.text2, marginLeft: 6, flex: 1 }]}>{t("write.publicBadge")}</Text>
            </View>
            <TextInput
              accessibilityLabel={t("write.content")}
              accessibilityHint={t("write.contentHelp")}
              placeholder={t("write.content")}
              placeholderTextColor={theme.text3}
              value={draft.content}
              onChangeText={(content) => set({ content })}
              multiline
              style={[TYPE.memory, { color: theme.text, minHeight: 220, textAlignVertical: "top", backgroundColor: theme.surface2, borderRadius: RADIUS.group, borderWidth: 1, borderColor: err("too_short", "too_long", "too_large") ? theme.danger : theme.border, padding: S.lg, writingDirection: directionOf(draft.language) }]}
            />
            <Text style={[TYPE.meta, { color: err("too_long", "too_large") ? theme.danger : theme.text3, marginTop: S.xs }]}>
              {t("write.contentHelp")} {t("write.counter", { n: codePoints(normalizeText(draft.content)) })}
            </Text>
            {err("too_short", "too_long", "too_large") ? <P tone="danger" size="meta">{err("too_short", "too_long", "too_large")!}</P> : null}
            <Group label={t("write.language")}>
              <Row label={languageName(draft.language, locale)} value={t("common.edit")} chevron onPress={() => setLangOpen(true)} />
            </Group>
            <Options
              label={t("write.recipient")}
              value={draft.recipient.type}
              onChange={(type) => set({ recipient: type === "future_year" ? { type, year: draft.recipient.type === "future_year" ? draft.recipient.year : String(year + 50) } : { type } })}
              options={[
                { value: "next_generation", label: t("recipient.next_generation") },
                { value: "all_future_generations", label: t("recipient.all_future_generations") },
                { value: "future_year", label: t("write.recipient.custom") },
              ]}
            />
            {draft.recipient.type === "future_year" ? (
              <View style={{ marginTop: S.md }}>
                <Field label={t("write.year")} keyboardType="number-pad" value={draft.recipient.year} onChangeText={(y) => set({ recipient: { type: "future_year", year: y } })} maxLength={5} error={err("year_invalid", "year_not_future")} />
              </View>
            ) : null}
            <View style={{ marginTop: S.lg }}>
              <Button kind="plain" icon="lock-closed-outline" label={t("write.keepPrivate")} onPress={keepPrivate} full={false} />
            </View>
            <PickerSheet visible={langOpen} title={t("write.language")} closeLabel={t("common.close")} value={draft.language} onSelect={(language) => set({ language })} onClose={() => setLangOpen(false)} options={[...new Set([draft.language, ...LANGUAGES])].map((l) => ({ value: l, label: languageName(l, locale) }))} />
          </>
        ) : null}

        {step === 1 ? (
          <>
            <Options label={t("write.identity")} value={draft.identity} onChange={(identity) => set({ identity })} options={(["anonymous", "pseudonym", "self_declared_name"] as const).map((i) => ({ value: i, label: t(`write.identity.${i}` as MessageKey) }))} />
            {draft.identity !== "anonymous" ? (
              <View style={{ marginTop: S.md }}>
                <Field label={t("write.name")} value={draft.name} onChangeText={(name) => set({ name })} maxLength={64} error={err("name_required", "name_too_long")} />
              </View>
            ) : null}
            <Options
              label={t("write.key")}
              value={keyChoice}
              onChange={setKeyChoice}
              options={[
                { value: "fresh", label: t("write.key.freshTitle"), detail: t("write.key.freshText") },
                { value: "device", label: t("write.key.deviceTitle"), detail: t("write.key.deviceText") },
              ]}
            />
          </>
        ) : null}

        {step === 2 ? (
          <>
            <P tone="secondary">{t("write.detailsOptional")}</P>
            <Options label={t("write.authorship")} value={draft.authorship} onChange={(authorship) => set({ authorship })} options={(["human", "ai_assisted", "undisclosed"] as const).map((a) => ({ value: a, label: t(`write.authorship.${a}` as MessageKey) }))} />
            <Options label={t("write.category")} value={draft.category} onChange={(category) => set({ category })} options={CATEGORIES.map((c) => ({ value: c, label: t(`category.${c}` as MessageKey) }))} />
            <View style={{ marginTop: S.xl }}>
              <Field label={`${t("write.note")} ${t("common.optional")}`} help={t("write.noteHelp")} value={draft.note} onChangeText={(note) => set({ note })} multiline error={err("note_too_long")} />
            </View>
          </>
        ) : null}

        {step === 3 && key ? <Review info={info} body={memoryBody(draft)} keyPair={key} onEdit={goTo} onHeld={onHeld} /> : null}

        {step < 3 ? (
          <View style={{ marginTop: S.xl }}>
            {tried[step] && stepProblems.length > 0 ? <Notice kind="error">{t(`problem.${stepProblems[0]!}` as MessageKey)}</Notice> : null}
            <Button label={step === 2 ? t("write.review") : t("common.next")} onPress={() => void next()} />
            {step > 0 ? <Button kind="plain" label={t("common.back")} onPress={() => goTo(step - 1)} /> : null}
          </View>
        ) : null}
      </ScrollView>
    </Sheet>
  );
}

function Review({ info, body, keyPair, onEdit, onHeld }: { info: RelayInfo; body: v2.MemoryBody; keyPair: v2.KeyPair; onEdit: (step: number) => void; onHeld: () => void }) {
  const { t, locale, held } = useApp();
  const theme = useTheme();
  const [showKey, setShowKey] = useState(false);
  const [checks, setChecks] = useState([false, false, false, false]);
  const [signing, setSigning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const abort = useRef({ aborted: false });
  const difficulty = memoryDifficulty(info.min_difficulty);
  const all = checks.every(Boolean);
  useEffect(() => () => void (abort.current.aborted = true), []);

  const sign = async () => {
    abort.current = { aborted: false };
    setError(null);
    setSigning(true);
    AccessibilityInfo.announceForAccessibility(t("review.signingCalm"));
    try {
      const { signed } = await signMemory(info.network, body, keyPair, difficulty, { signal: abort.current });
      await held.hold(signed, info.network);
      success();
      AccessibilityInfo.announceForAccessibility(t("held.signedAnnounce"));
      onHeld();
    } catch (e) {
      if (!abort.current.aborted) setError((e as Error).message);
      setSigning(false);
    }
  };

  return (
    <View>
      <P tone="secondary">{t("review.lead")}</P>
      <NetworkBanner />
      <View style={{ paddingVertical: S.lg, borderTopWidth: 1, borderBottomWidth: 1, borderColor: theme.hairline, marginBottom: S.md }}>
        <MemoryView body={body} t={t} locale={locale} />
      </View>
      <Button kind="plain" label={`${t("common.edit")}: ${t("write.step.message")}`} onPress={() => onEdit(0)} full={false} />
      <Group label={t("review.fields")}>
        <View style={{ padding: S.lg }}>
          <Meta label={t("write.identity")} value={body.display_name ?? t("common.anonymous")} />
          <Meta label={t("read.authorship")} value={t(`memory.authorship.${body.authorship}` as MessageKey)} />
          {body.context_note ? <Meta label={t("write.note")} value={body.context_note} /> : null}
          <Meta label={t("review.claimed")} value={formatDate(new Date().toISOString(), locale)} />
          <Meta label={t("review.authorKey")} value={t("review.keyId", { id: keyPair.keyId })} mono />
          <Button kind="plain" label={showKey ? t("review.hideKey") : t("review.fullKey", { n: String(keyPair.publicKey.length) })} onPress={() => setShowKey((v) => !v)} full={false} />
          {showKey ? <Meta label={t("review.authorKey")} value={keyPair.publicKey} mono /> : null}
          <Meta label={t("review.network")} value={info.network} />
          <Meta label={t("review.difficulty")} value={t("review.difficultyValue", { bits: difficulty })} />
        </View>
      </Group>
      <Button kind="plain" label={`${t("common.edit")}: ${t("write.step.signature")}`} onPress={() => onEdit(1)} full={false} />
      <Group label={t("review.understand")}>
        {(["review.c1", "review.c2", "review.c3", "review.c4"] as const).map((k, i) => (
          <Check key={k} label={t(k)} checked={checks[i]!} onChange={(v) => setChecks((c) => c.map((x, j) => (j === i ? v : x)))} />
        ))}
      </Group>
      <View style={{ marginTop: S.xl }}>
        {error ? <Notice kind="error">{t("common.error", { message: error })}</Notice> : null}
        {signing ? (
          <>
            <Loading label={t("review.signingCalm")} />
            <Button kind="plain" label={t("review.stop")} onPress={() => (abort.current.aborted = true)} />
          </>
        ) : (
          <>
            <Button label={t("review.sign", { hours: WITHDRAWAL_WINDOW_HOURS })} disabled={!all} onPress={() => void sign()} />
            <Text style={[TYPE.meta, { color: theme.text3, textAlign: "center" }]}>{all ? t("review.nothingSent") : t("review.why")}</Text>
          </>
        )}
      </View>
    </View>
  );
}

function HeldDetail({ memory, onClose }: { memory: HeldMemory; onClose: () => void }) {
  const { t, locale, held, relay } = useApp();
  const theme = useTheme();
  const [m, setM] = useState(memory);
  const [busy, setBusy] = useState(false);
  const waiting = m.state === "held" && isHeld(m, new Date());

  const send = async (early: boolean) => {
    setBusy(true);
    try {
      const r = await held.publish(m.id, relay, { early });
      if (r.state === "published") success();
      AccessibilityInfo.announceForAccessibility(r.state === "published" ? t("held.published", { relay: relay.baseUrl }) : explainRefusal(t, r.result.code, r.result.message));
    } finally {
      const fresh = await held.get(m.id);
      if (fresh) setM(fresh);
      setBusy(false);
    }
  };
  const publish = () => {
    if (!waiting) return void send(false);
    confirmAlert(t("held.publishNowTitle"), t("held.publishNowConfirm"), [
      { text: t("common.cancel"), style: "cancel" },
      { text: t("held.publishNow"), style: "destructive", onPress: () => void send(true) },
    ]);
  };
  const remove = () =>
    confirmAlert(m.state === "published" ? t("held.removeLocal") : t("held.withdraw"), m.state === "published" ? t("held.removeLocalConfirm") : t("held.deleteConfirm"), [
      { text: t("common.cancel"), style: "cancel" },
      { text: t("common.delete"), style: "destructive", onPress: () => void held.remove(m.id).then(onClose) },
    ]);

  return (
    <Sheet visible onClose={onClose} title={t("held.section")} closeLabel={t("common.done")}>
      <ScrollView contentContainerStyle={{ padding: S.lg, paddingBottom: S.xxxl }}>
        <NetworkBanner />
        <Text accessibilityLiveRegion="polite" style={[TYPE.body, { color: theme.text, fontWeight: "600", marginBottom: S.lg }]}>
          {statusOf(t, m, locale)}
        </Text>
        {m.state === "held" && !waiting ? <P tone="secondary">{t("held.readyLong")}</P> : null}
        {m.state === "held" && m.result ? <Notice kind="warning">{explainRefusal(t, m.result.code, m.result.message)}</Notice> : null}
        <View style={{ paddingVertical: S.lg, borderTopWidth: 1, borderBottomWidth: 1, borderColor: theme.hairline, marginBottom: S.lg }}>
          <MemoryView body={m.signed.event.body} t={t} locale={locale} date={formatDate(m.created_at, locale, false)} />
        </View>
        <Meta label={t("read.id")} value={m.id} mono />
        <Meta label={t("read.network")} value={m.network} />
        <View style={{ marginTop: S.lg }}>
          {busy ? <Loading label={t("held.sending")} /> : null}
          {m.state === "held" ? <Button kind={waiting ? "secondary" : "primary"} label={waiting ? t("held.publishNow") : t("held.publish")} disabled={busy} onPress={publish} /> : null}
          <Button kind="plain" icon="share-outline" label={t("held.share")} onPress={() => void shareTextFile(`humanity-memory-${m.id.slice(0, 12)}.json`, JSON.stringify(m.signed, null, 2) + "\n", "application/json")} />
        </View>
        <View style={{ marginTop: S.xxl }}>
          <Button kind="danger" label={m.state === "published" ? t("held.removeLocal") : t("held.withdraw")} onPress={remove} />
        </View>
      </ScrollView>
    </Sheet>
  );
}

