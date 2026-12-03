import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Pressable, ScrollView, Share, StyleSheet, Text, TextInput, View } from "react-native";
import * as v2 from "@humanity/protocol/v2";
import type { MessageKey } from "../i18n";
import { isSealed, yearsFrom, type Letter } from "../logic/letters";
import { isTestNetwork } from "../logic/relay";
import { LETTER_MAX_YEARS, LETTER_MIN_DAYS, ReceiveError, checkLetterDraft, isLetterSealed, letterDifficulty, letterLink, parseLetterReference, type ReceivedRecord, type SealedRecord } from "../logic/sealed";
import { letterKey } from "../platform/device";
import { Button, Empty, Field, Icon, type IconName, Loading, Notice, Options, P, SectionLabel, Sheet, useTheme, confirmAlert } from "./components";
import { useApp } from "./context";
import { codeLines, formatDate } from "./format";
import { useNav } from "./nav";
import { MONO, RADIUS, S, TYPE } from "./theme";
import { DateWheel } from "./DateWheel";

const YEARS = [1, 5, 10, 18, 25] as const;

type Opened = { kind: "sealed"; id: string } | { kind: "received"; id: string } | { kind: "local"; letter: Letter };

/**
 * Letters (HIP-0002): sealed on this phone, then kept in the network until the date the writer chose, and opened by
 * their recipients with a letter code. Letters written before letters went into the network stay on this phone until
 * their writer seals them into the network.
 */
export function LettersPane({ composing, setComposing }: { composing: boolean; setComposing: (v: boolean) => void }) {
  const { letters, sealed, received, relay, timeLock, t, locale, dataVersion } = useApp();
  const { letterRef, setLetterRef, letterSeed, setLetterSeed } = useNav();
  const [local, setLocal] = useState<Letter[]>([]);
  const [mine, setMine] = useState<SealedRecord[]>([]);
  const [theirs, setTheirs] = useState<ReceivedRecord[]>([]);
  const [open, setOpen] = useState<Opened | null>(null);
  const [receiving, setReceiving] = useState<string | null>(null);
  const [resealing, setResealing] = useState<Letter | null>(null);
  const busy = useRef(false);

  const reload = useCallback(() => {
    letters.list().then(setLocal, () => setLocal([]));
    sealed.list().then(setMine, () => setMine([]));
    received.list().then(setTheirs, () => setTheirs([]));
  }, [letters, sealed, received]);

  // Letters whose withdrawal window has ended are sent, and received letters whose date has come are opened. Both
  // happen only while the app is open; failures leave everything as it was, to be tried again next time.
  const work = useCallback(async () => {
    if (busy.current) return;
    busy.current = true;
    try {
      const due = await sealed.due();
      if (due.length) {
        const network = (await relay.info()).network;
        for (const l of due) if (l.network === network) await sealed.publish(l.id, relay);
      }
      await received.openDue(timeLock);
    } catch {
      /* offline or the relay is unavailable: try again later */
    } finally {
      busy.current = false;
      reload();
    }
  }, [sealed, received, relay, timeLock, reload]);

  useEffect(reload, [reload, dataVersion]);
  useEffect(() => {
    void work();
  }, [work, dataVersion]);
  useEffect(() => {
    if (letterRef !== null) {
      setReceiving(letterRef);
      setLetterRef(null);
    }
  }, [letterRef, setLetterRef]);

  const now = new Date();
  const fmt = (iso: string) => formatDate(iso, locale, false);
  const sealedStatus = (l: SealedRecord): string => {
    if (l.state === "held") return t("letters.state.held", { date: formatDate(l.hold_until, locale, true) });
    if (l.state === "refused") return t("letters.state.refused", { message: l.result?.message || l.result?.code || "" });
    if (l.state === "retracted") return t("letters.state.retracted");
    if (l.opened_at) return t("letters.openedEarly", { date: fmt(l.opened_at) });
    return isLetterSealed(l, now) ? t("letters.state.published", { date: fmt(l.open_at) }) : t("letters.readySince", { date: fmt(l.open_at) });
  };

  const written = [
    ...mine.map((l) => ({ key: `s:${l.id}`, title: t("letters.forWhom", { recipient: l.recipient }), status: sealedStatus(l), sealed: isLetterSealed(l, now), icon: l.state === "held" ? ("hourglass-outline" as IconName) : undefined, onPress: () => setOpen({ kind: "sealed", id: l.id }) })),
    ...local.map((l) => ({ key: `l:${l.id}`, title: t("letters.forWhom", { recipient: l.recipient }), status: isSealed(l, now) ? t("letters.local", { date: fmt(l.open_at) }) : l.opened_at ? t("letters.openedEarly", { date: fmt(l.opened_at) }) : t("letters.readySince", { date: fmt(l.open_at) }), sealed: isSealed(l, now), icon: "phone-portrait-outline" as IconName, onPress: () => setOpen({ kind: "local", letter: l }) })),
  ];
  const forMe = theirs.map((l) => ({
    key: `r:${l.id}`,
    title: l.content ? t("letters.forWhom", { recipient: l.content.to }) : t("letters.sealedLetter"),
    status: l.content ? t("letters.readySince", { date: fmt(l.open_at) }) : t("letters.sealedUntil", { date: fmt(l.open_at) }),
    sealed: !l.content,
    icon: undefined,
    onPress: () => setOpen({ kind: "received", id: l.id }),
  }));

  return (
    <>
      {written.length === 0 && forMe.length === 0 ? <Empty action={<Button full={false} center label={t("letters.new")} icon="add" onPress={() => setComposing(true)} />}>{t("letters.empty")}</Empty> : null}
      {forMe.length > 0 ? <List label={t("letters.section.received")} rows={forMe} /> : null}
      {written.length > 0 ? <List label={t("letters.section.written")} rows={written} /> : null}
      <View style={{ marginTop: S.lg }}>
        <Button kind="secondary" label={t("letters.receive")} icon="mail-unread-outline" onPress={() => setReceiving("")} />
      </View>
      {composing || resealing ? (
        <LetterEditor
          initial={resealing}
          seed={resealing ? null : letterSeed}
          onDone={(id) => {
            setLetterSeed(null);
            setComposing(false);
            setResealing(null);
            reload();
            if (id) setOpen({ kind: "sealed", id });
          }}
        />
      ) : null}
      {open?.kind === "sealed" ? <SealedDetail id={open.id} onDone={() => (setOpen(null), reload())} /> : null}
      {open?.kind === "received" ? <ReceivedDetail id={open.id} onDone={() => (setOpen(null), reload())} /> : null}
      {open?.kind === "local" ? <LocalDetail letter={open.letter} onReseal={() => (setResealing(open.letter), setOpen(null))} onDone={() => (setOpen(null), reload())} /> : null}
      {receiving !== null ? (
        <ReceiveSheet
          initial={receiving}
          onDone={(id) => {
            setReceiving(null);
            reload();
            if (id) setOpen({ kind: "received", id });
          }}
        />
      ) : null}
    </>
  );
}

function List({ label, rows }: { label: string; rows: { key: string; title: string; status: string; sealed: boolean; icon?: IconName; onPress: () => void }[] }) {
  const theme = useTheme();
  return (
    <>
      <SectionLabel>{label}</SectionLabel>
      <View style={{ backgroundColor: theme.surface2, borderRadius: RADIUS.group, borderWidth: StyleSheet.hairlineWidth, borderColor: theme.hairline, overflow: "hidden" }}>
        {rows.map((r, i) => (
          <Pressable
            key={r.key}
            accessibilityRole="button"
            accessibilityLabel={`${r.title}, ${r.status}`}
            onPress={r.onPress}
            style={({ pressed }) => [{ flexDirection: "row", alignItems: "center", paddingHorizontal: S.lg, paddingVertical: S.md, minHeight: 60 }, i > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderColor: theme.hairline }, pressed && { backgroundColor: theme.surface1 }]}
          >
            <Icon name={r.icon ?? (r.sealed ? "mail-outline" : "mail-open-outline")} size={22} color={r.sealed ? theme.text3 : theme.accentText} />
            <View style={{ flex: 1, marginLeft: S.md }}>
              <Text numberOfLines={1} style={[TYPE.body, { color: theme.text, fontWeight: "600" }]}>
                {r.title}
              </Text>
              <Text style={[TYPE.meta, { color: r.sealed ? theme.text3 : theme.text2, marginTop: 2 }]}>{r.status}</Text>
            </View>
            <Icon name="chevron-forward" size={16} color={theme.text3} />
          </Pressable>
        ))}
      </View>
    </>
  );
}

function SealedMark() {
  const { t } = useApp();
  const theme = useTheme();
  return (
    <View style={{ flexDirection: "row", alignItems: "center", marginBottom: S.lg }}>
      <Icon name="lock-closed" size={14} color={theme.text2} />
      <Text style={[TYPE.secondary, { color: theme.text2, marginLeft: 6, flex: 1 }]}>{t("letters.sealedMark")}</Text>
    </View>
  );
}

function LetterEditor({ initial, seed, onDone }: { initial: Letter | null; seed: string | null; onDone: (sealedId: string | null) => void }) {
  const { letters, sealed, info, timeLock, t, locale } = useApp();
  const theme = useTheme();
  const [recipient, setRecipient] = useState(initial?.recipient ?? "");
  const [body, setBody] = useState(initial?.body ?? seed ?? "");
  const now = useMemo(() => new Date(), []);
  const [openAt, setOpenAt] = useState<Date>(() => (initial ? new Date(initial.open_at) : yearsFrom(now, 10)));
  const minimum = useMemo(() => new Date(now.getFullYear(), now.getMonth(), now.getDate() + LETTER_MIN_DAYS), [now]);
  const maximum = useMemo(() => yearsFrom(now, LETTER_MAX_YEARS), [now]);
  const [tried, setTried] = useState(false);
  const [progress, setProgress] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const cancelled = useRef({ aborted: false });
  const problems = checkLetterDraft(recipient, body, openAt, now);
  const dirty = !initial && (recipient.trim() !== "" || body.trim() !== "");
  const network = info.state === "ok" ? info.value : null;

  const doSeal = async () => {
    if (!network) return setError(t("letters.noNetwork"));
    setError(null);
    setProgress(0);
    try {
      const writer = await letterKey();
      const record = await sealed.seal({
        network: network.network,
        recipient,
        body,
        language: locale,
        openAt,
        writerKey: writer.publicKey,
        difficulty: letterDifficulty(network.min_difficulty),
        timeLock,
        onProgress: setProgress,
        signal: cancelled.current,
      });
      if (initial) await letters.remove(initial.id);
      onDone(record.id);
    } catch (e) {
      if (!cancelled.current.aborted) setError(t("common.error", { message: (e as Error).message }));
      setProgress(null);
    }
  };
  const seal = () => {
    setTried(true);
    if (problems.length) return;
    confirmAlert(t("letters.consentTitle"), t("letters.consentText"), [
      { text: t("common.cancel"), style: "cancel" },
      { text: t("letters.consentOk"), onPress: () => void doSeal() },
    ]);
  };
  const close = () => {
    if (progress !== null) cancelled.current.aborted = true;
    if (!dirty || progress !== null) return onDone(null);
    confirmAlert(t("letters.discardTitle"), undefined, [
      { text: t("notes.keepEditing"), style: "cancel" },
      { text: t("notes.discard"), style: "destructive", onPress: () => onDone(null) },
    ]);
  };

  const quick = YEARS.map((y) => ({ label: y === 1 ? t("letters.quickOneYear") : t("letters.quickYears", { n: y }), date: yearsFrom(now, y) }));

  return (
    <Sheet visible onClose={close} title={t("letters.editorTitle")} closeLabel={t("common.cancel")}>
      <ScrollView contentContainerStyle={{ padding: S.lg, paddingBottom: S.xxxl }} keyboardShouldPersistTaps="handled">
        <SealedMark />
        {seed ? <Notice>{t("letters.fromNote")}</Notice> : null}
        {network && isTestNetwork(network.network) ? <Notice kind="warning">{t("letters.testNetwork", { network: network.network })}</Notice> : null}
        <Text style={[TYPE.label, { color: theme.text, fontSize: 15, marginBottom: S.xs }]}>{t("letters.to")}</Text>
        <TextInput
          accessibilityLabel={t("letters.to")}
          placeholder={t("letters.toPlaceholder")}
          placeholderTextColor={theme.text3}
          value={recipient}
          onChangeText={setRecipient}
          maxLength={v2.LETTER_LIMITS.maxToCodePoints}
          autoFocus={!initial}
          editable={progress === null}
          style={[TYPE.title, { color: theme.text, paddingVertical: S.sm, borderBottomWidth: 1, borderColor: tried && (problems.includes("no_recipient") || problems.includes("recipient_too_long")) ? theme.danger : theme.border, marginBottom: S.lg }]}
        />
        <TextInput
          accessibilityLabel={t("letters.body")}
          placeholder={t("letters.body")}
          placeholderTextColor={theme.text3}
          value={body}
          onChangeText={setBody}
          multiline
          editable={progress === null}
          style={[TYPE.memory, { color: theme.text, minHeight: 240, textAlignVertical: "top", backgroundColor: theme.surface2, borderRadius: RADIUS.group, borderWidth: 1, borderColor: tried && (problems.includes("empty") || problems.includes("too_long")) ? theme.danger : theme.border, padding: S.lg }]}
        />
        <View style={{ marginTop: S.xl }}>
          <Text style={[TYPE.label, { color: theme.text, fontSize: 15, marginBottom: S.xs }]}>{t("letters.opens")}</Text>
          <Text accessibilityLiveRegion="polite" style={[TYPE.title, { color: theme.text, marginBottom: S.md }]}>
            {formatDate(openAt.toISOString(), locale, false)} · {t("letters.inHowLong", { span: spanText(now, openAt, t) })}
          </Text>
          <DateWheel value={openAt} onChange={setOpenAt} minimum={minimum} maximum={maximum} quick={quick} locale={locale} chooseLabel={t("letters.chooseDate")} />
        </View>
        {tried && problems.length ? <Notice kind="error">{problems.map((p) => t(`letters.problem.${p}` as MessageKey)).join(" ")}</Notice> : null}
        {error ? <Notice kind="error">{error}</Notice> : null}
        <P tone="secondary" size="secondary" style={{ marginBottom: S.lg }}>
          {t("letters.sealNote", { date: formatDate(openAt.toISOString(), locale, false) })}
        </P>
        {progress !== null ? <Loading label={t("letters.sealing", { n: progress })} /> : <Button label={t("letters.seal")} icon="mail-outline" onPress={seal} />}
      </ScrollView>
    </Sheet>
  );
}

function CodeBlock({ letter }: { letter: SealedRecord }) {
  const { t, locale } = useApp();
  const theme = useTheme();
  const code = letter.codes[0];
  if (!code) return null;
  const date = formatDate(letter.open_at, locale, false);
  const share = () =>
    void Share.share({ message: t("letters.shareText", { recipient: letter.recipient, date, link: letterLink(letter.id, code), id: letter.id, code: v2.formatLetterCode(code) }) }).catch(() => {});
  return (
    <View style={{ marginTop: S.xl }}>
      <Text style={[TYPE.label, { color: theme.text, fontSize: 15, marginBottom: S.sm }]}>{t("letters.codeFor", { recipient: letter.recipient })}</Text>
      <View accessible accessibilityLabel={`${t("letters.codeFor", { recipient: letter.recipient })}: ${code.split("").join(" ")}`} style={{ backgroundColor: theme.surface2, borderRadius: RADIUS.group, borderWidth: 1, borderColor: theme.border, paddingVertical: S.lg, paddingHorizontal: S.md, alignItems: "center", marginBottom: S.sm }}>
        <Text selectable style={{ fontFamily: MONO, fontSize: 17, letterSpacing: 1, color: theme.text, textAlign: "center" }}>
          {codeLines(v2.formatLetterCode(code))}
        </Text>
      </View>
      <P tone="secondary" size="secondary" style={{ marginBottom: S.lg }}>
        {t("letters.codeHelp", { date })}
      </P>
      <Button kind="secondary" label={t("letters.shareCode")} icon="share-outline" onPress={share} />
    </View>
  );
}

function SealedDetail({ id, onDone }: { id: string; onDone: () => void }) {
  const { sealed, relay, info, t, locale } = useApp();
  const theme = useTheme();
  const [letter, setLetter] = useState<SealedRecord | null>(null);
  const [working, setWorking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(() => void sealed.get(id).then(setLetter), [sealed, id]);
  useEffect(load, [load]);
  if (!letter) return null;
  const sealedNow = isLetterSealed(letter, new Date());
  const openDate = formatDate(letter.open_at, locale, false);
  const run = async (f: () => Promise<void>) => {
    setWorking(true);
    setError(null);
    try {
      await f();
    } catch (e) {
      setError(t("common.error", { message: (e as Error).message }));
    } finally {
      setWorking(false);
      load();
    }
  };

  const openEarly = () =>
    confirmAlert(t("letters.openEarlyConfirm", { date: openDate }), undefined, [
      { text: t("common.cancel"), style: "cancel" },
      { text: t("letters.open"), onPress: () => void sealed.openEarly(letter.id).then(load) },
    ]);
  const sendNow = () =>
    confirmAlert(t("letters.sendNow"), t("letters.sendNowConfirm"), [
      { text: t("common.cancel"), style: "cancel" },
      {
        text: t("letters.sendNow"),
        onPress: () =>
          void run(async () => {
            const r = await sealed.publish(letter.id, relay, { early: true });
            if (r.state === "held") setError(t("letters.notSent", { message: r.result.message || r.result.code }));
          }),
      },
    ]);
  const withdraw = () =>
    confirmAlert(t("letters.withdraw"), t("letters.withdrawConfirm"), [
      { text: t("common.cancel"), style: "cancel" },
      { text: t("letters.withdraw"), style: "destructive", onPress: () => void sealed.withdraw(letter.id).then(onDone) },
    ]);
  const retract = () =>
    confirmAlert(t("letters.retract"), t("letters.retractConfirm"), [
      { text: t("common.cancel"), style: "cancel" },
      {
        text: t("letters.retract"),
        style: "destructive",
        onPress: () =>
          void run(async () => {
            const difficulty = info.state === "ok" ? (info.value.min_difficulty.retraction ?? 8) : 8;
            const r = await sealed.retract(letter.id, relay, Math.min(Math.max(difficulty, 0), 32));
            if (!r.ok) setError(t("letters.retractFailed", { message: r.message || r.code }));
          }),
      },
    ]);

  return (
    <Sheet visible onClose={onDone} title={t("letters.editorTitle")} closeLabel={t("common.done")}>
      <ScrollView contentContainerStyle={{ padding: S.lg, paddingBottom: S.xxxl }}>
        <Text style={[TYPE.meta, { color: theme.text3, marginBottom: S.sm }]}>{t("letters.written", { date: formatDate(letter.created_at, locale, false) })}</Text>
        <Text accessibilityRole="header" style={[TYPE.title, { color: theme.text, marginBottom: S.sm }]}>
          {t("letters.forWhom", { recipient: letter.recipient })}
        </Text>
        <Text style={[TYPE.secondary, { color: theme.text2, marginBottom: S.lg }]}>{t(`letters.detail.${letter.state}` as MessageKey, { date: formatDate(letter.hold_until, locale, true), open: openDate })}</Text>
        {sealedNow ? (
          <View style={{ alignItems: "center", paddingVertical: S.xl }}>
            <Icon name="mail-outline" size={40} color={theme.accentText} />
            <View style={{ width: 24, height: 1, backgroundColor: theme.accent, marginVertical: S.lg }} />
            <Text style={[TYPE.memory, { color: theme.text2, textAlign: "center" }]}>{t("letters.sealedText", { date: openDate })}</Text>
          </View>
        ) : (
          <>
            {letter.opened_at ? <Text style={[TYPE.meta, { color: theme.text3, marginBottom: S.md }]}>{t("letters.openedEarly", { date: formatDate(letter.opened_at, locale, false) })}</Text> : null}
            <Text selectable style={[TYPE.memory, { color: theme.text }]}>
              {letter.body}
            </Text>
            <View style={{ width: 24, height: 1, backgroundColor: theme.accent, marginTop: S.lg }} />
          </>
        )}
        {letter.state !== "retracted" ? <CodeBlock letter={letter} /> : null}
        {error ? <Notice kind="error">{error}</Notice> : null}
        <View style={{ marginTop: S.xl }}>
          {working ? <Loading label={t("held.sending")} /> : null}
          {!working && letter.state === "held" ? <Button label={t("letters.sendNow")} icon="paper-plane-outline" onPress={sendNow} /> : null}
          {sealedNow ? <Button kind="secondary" label={t("letters.openEarly")} icon="mail-open-outline" onPress={openEarly} /> : null}
          {!working && letter.state === "held" ? <Button kind="danger" label={t("letters.withdraw")} onPress={withdraw} /> : null}
          {!working && letter.state === "published" ? <Button kind="danger" label={t("letters.retract")} onPress={retract} /> : null}
          {letter.state === "refused" || letter.state === "retracted" ? <Button kind="danger" label={t("held.removeLocal")} onPress={withdraw} /> : null}
        </View>
      </ScrollView>
    </Sheet>
  );
}

function ReceivedDetail({ id, onDone }: { id: string; onDone: () => void }) {
  const { received, t, locale } = useApp();
  const theme = useTheme();
  const [letter, setLetter] = useState<ReceivedRecord | null>(null);
  useEffect(() => void received.get(id).then(setLetter), [received, id]);
  if (!letter) return null;
  const openDate = formatDate(letter.open_at, locale, false);
  const remove = () =>
    confirmAlert(t("letters.removeReceived"), t("letters.removeReceivedConfirm"), [
      { text: t("common.cancel"), style: "cancel" },
      { text: t("common.delete"), style: "destructive", onPress: () => void received.remove(letter.id).then(onDone) },
    ]);
  return (
    <Sheet visible onClose={onDone} title={t("letters.receivedTitle")} closeLabel={t("common.done")}>
      <ScrollView contentContainerStyle={{ padding: S.lg, paddingBottom: S.xxxl }}>
        {letter.content ? (
          <>
            <Text style={[TYPE.meta, { color: theme.text3, marginBottom: S.sm }]}>{t("letters.written", { date: formatDate(letter.content.written_at, locale, false) })}</Text>
            <Text accessibilityRole="header" style={[TYPE.title, { color: theme.text, marginBottom: S.lg }]}>
              {t("letters.forWhom", { recipient: letter.content.to })}
            </Text>
            <Text selectable style={[TYPE.memory, { color: theme.text }]}>
              {letter.content.body}
            </Text>
            {letter.content.from ? <Text style={[TYPE.memory, { color: theme.text2, marginTop: S.lg }]}>{letter.content.from}</Text> : null}
            <View style={{ width: 24, height: 1, backgroundColor: theme.accent, marginTop: S.lg }} />
          </>
        ) : (
          <View style={{ alignItems: "center", paddingVertical: S.xxl }}>
            <Icon name="mail-outline" size={40} color={theme.accentText} />
            <View style={{ width: 24, height: 1, backgroundColor: theme.accent, marginVertical: S.lg }} />
            <Text style={[TYPE.memory, { color: theme.text2, textAlign: "center" }]}>{t("letters.receivedWaiting", { date: openDate })}</Text>
          </View>
        )}
        <View style={{ marginTop: S.xl }}>
          <Button kind="danger" label={t("letters.removeReceived")} onPress={remove} />
        </View>
      </ScrollView>
    </Sheet>
  );
}

function LocalDetail({ letter, onReseal, onDone }: { letter: Letter; onReseal: () => void; onDone: () => void }) {
  const { letters, t, locale } = useApp();
  const theme = useTheme();
  const [current, setCurrent] = useState(letter);
  const sealedNow = isSealed(current, new Date());
  const openDate = formatDate(current.open_at, locale, false);
  const openEarly = () =>
    confirmAlert(t("letters.openEarlyConfirm", { date: openDate }), undefined, [
      { text: t("common.cancel"), style: "cancel" },
      { text: t("letters.open"), onPress: () => void letters.openEarly(current.id).then(() => setCurrent({ ...current, opened_at: new Date().toISOString() })) },
    ]);
  const remove = () =>
    confirmAlert(t("letters.deleteConfirm"), undefined, [
      { text: t("common.cancel"), style: "cancel" },
      { text: t("common.delete"), style: "destructive", onPress: () => void letters.remove(current.id).then(onDone) },
    ]);
  return (
    <Sheet visible onClose={onDone} title={t("letters.localTitle")} closeLabel={t("common.done")}>
      <ScrollView contentContainerStyle={{ padding: S.lg, paddingBottom: S.xxxl }}>
        <Text style={[TYPE.meta, { color: theme.text3, marginBottom: S.sm }]}>{t("letters.written", { date: formatDate(current.created_at, locale, false) })}</Text>
        <Text accessibilityRole="header" style={[TYPE.title, { color: theme.text, marginBottom: S.lg }]}>
          {t("letters.forWhom", { recipient: current.recipient })}
        </Text>
        <Notice kind="warning">{t("letters.toNetworkHelp")}</Notice>
        {sealedNow ? (
          <View style={{ alignItems: "center", paddingVertical: S.xl }}>
            <Icon name="mail-outline" size={40} color={theme.accentText} />
            <View style={{ width: 24, height: 1, backgroundColor: theme.accent, marginVertical: S.lg }} />
            <Text style={[TYPE.memory, { color: theme.text2, textAlign: "center" }]}>{t("letters.sealedText", { date: openDate })}</Text>
          </View>
        ) : (
          <>
            {current.opened_at ? <Text style={[TYPE.meta, { color: theme.text3, marginBottom: S.md }]}>{t("letters.openedEarly", { date: formatDate(current.opened_at, locale, false) })}</Text> : null}
            <Text selectable style={[TYPE.memory, { color: theme.text }]}>
              {current.body}
            </Text>
          </>
        )}
        <View style={{ marginTop: S.xl }}>
          {sealedNow ? <Button label={t("letters.toNetwork")} icon="cloud-upload-outline" onPress={onReseal} /> : null}
          {sealedNow ? <Button kind="secondary" label={t("letters.openEarly")} icon="mail-open-outline" onPress={openEarly} /> : null}
          <Button kind="danger" label={t("common.delete")} onPress={remove} />
        </View>
      </ScrollView>
    </Sheet>
  );
}

function ReceiveSheet({ initial, onDone }: { initial: string; onDone: (id: string | null) => void }) {
  const { received, relay, timeLock, t } = useApp();
  const [text, setText] = useState(initial);
  const [working, setWorking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const go = async () => {
    setError(null);
    const ref = parseLetterReference(text);
    if (!ref) return setError(t("letters.receiveProblem.unparsed"));
    setWorking(true);
    try {
      const r = await received.receive(relay, ref.id, ref.code, timeLock);
      onDone(r.id);
    } catch (e) {
      if (e instanceof ReceiveError) setError(t(`letters.receiveProblem.${e.problem}` as MessageKey));
      else if ((e as { code?: string }).code === "network" || (e as { status?: number }).status === 0) setError(t("letters.receiveProblem.network"));
      else setError(t("letters.openFailed", { message: (e as Error).message }));
    } finally {
      setWorking(false);
    }
  };
  return (
    <Sheet visible onClose={() => onDone(null)} title={t("letters.receiveTitle")} closeLabel={t("common.cancel")}>
      <ScrollView contentContainerStyle={{ padding: S.lg, paddingBottom: S.xxxl }} keyboardShouldPersistTaps="handled">
        <P tone="secondary" style={{ marginBottom: S.lg }}>
          {t("letters.receiveLead")}
        </P>
        <Field label={t("letters.receiveField")} value={text} onChangeText={setText} multiline autoCapitalize="none" autoCorrect={false} autoComplete="off" style={{ fontFamily: MONO, minHeight: 96, textAlignVertical: "top" }} />
        {error ? <Notice kind="error">{error}</Notice> : null}
        {working ? <Loading label={t("letters.receiving")} /> : <Button label={t("letters.receiveGo")} icon="mail-open-outline" onPress={() => void go()} />}
      </ScrollView>
    </Sheet>
  );
}

/** "in 49 years and 3 months", "in 5 months", "in 12 days" — how long a letter will wait. */
function spanText(from: Date, to: Date, t: ReturnType<typeof useApp>["t"]): string {
  let months = (to.getFullYear() - from.getFullYear()) * 12 + (to.getMonth() - from.getMonth());
  if (to.getDate() < from.getDate()) months--;
  const years = Math.floor(months / 12);
  const rest = months % 12;
  if (years > 0) return rest > 0 ? t("letters.spanYearsMonths", { y: years, m: rest }) : t("letters.spanYears", { y: years });
  if (months > 0) return t("letters.spanMonths", { m: months });
  return t("letters.spanDays", { d: Math.max(1, Math.round((to.getTime() - from.getTime()) / 86_400_000)) });
}
