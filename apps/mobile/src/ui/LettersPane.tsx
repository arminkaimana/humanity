import { useCallback, useEffect, useMemo, useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import type { MessageKey } from "../i18n";
import { checkLetter, isSealed, yearsFrom, type Letter } from "../logic/letters";
import { Button, Empty, Icon, Notice, Options, P, Sheet, useTheme, confirmAlert } from "./components";
import { useApp } from "./context";
import { formatDate } from "./format";
import { RADIUS, S, TYPE } from "./theme";

const YEARS = [1, 5, 10, 18, 25] as const;

/** Private letters to the future: sealed on this phone until the date chosen. Never published, never sent. */
export function LettersPane({ composing, setComposing }: { composing: boolean; setComposing: (v: boolean) => void }) {
  const { letters, t, locale, dataVersion } = useApp();
  const theme = useTheme();
  const [list, setList] = useState<Letter[]>([]);
  const [open, setOpen] = useState<Letter | null>(null);
  const reload = useCallback(() => {
    letters.list().then(setList, () => setList([]));
  }, [letters]);
  useEffect(reload, [reload, dataVersion]);
  const now = new Date();

  return (
    <>
      {list.length === 0 ? <Empty action={<Button full={false} center label={t("letters.new")} icon="add" onPress={() => setComposing(true)} />}>{t("letters.empty")}</Empty> : null}
      {list.length > 0 ? (
        <View style={{ backgroundColor: theme.surface2, borderRadius: RADIUS.group, borderWidth: StyleSheet.hairlineWidth, borderColor: theme.hairline, overflow: "hidden" }}>
          {list.map((l, i) => {
            const sealed = isSealed(l, now);
            const status = sealed ? t("letters.sealedUntil", { date: formatDate(l.open_at, locale, false) }) : l.opened_at ? t("letters.openedEarly", { date: formatDate(l.opened_at, locale, false) }) : t("letters.readySince", { date: formatDate(l.open_at, locale, false) });
            return (
              <Pressable
                key={l.id}
                accessibilityRole="button"
                accessibilityLabel={`${t("letters.forWhom", { recipient: l.recipient })}, ${status}`}
                onPress={() => setOpen(l)}
                style={({ pressed }) => [{ flexDirection: "row", alignItems: "center", paddingHorizontal: S.lg, paddingVertical: S.md, minHeight: 60 }, i > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderColor: theme.hairline }, pressed && { backgroundColor: theme.surface1 }]}
              >
                <Icon name={sealed ? "mail-outline" : "mail-open-outline"} size={22} color={sealed ? theme.text3 : theme.accentText} />
                <View style={{ flex: 1, marginLeft: S.md }}>
                  <Text numberOfLines={1} style={[TYPE.body, { color: theme.text, fontWeight: "600" }]}>
                    {t("letters.forWhom", { recipient: l.recipient })}
                  </Text>
                  <Text style={[TYPE.meta, { color: sealed ? theme.text3 : theme.text2, marginTop: 2 }]}>{status}</Text>
                </View>
                <Icon name="chevron-forward" size={16} color={theme.text3} />
              </Pressable>
            );
          })}
        </View>
      ) : null}
      {composing ? <LetterEditor onDone={() => (setComposing(false), reload())} /> : null}
      {open ? <LetterDetail letter={open} onDone={() => (setOpen(null), reload())} /> : null}
    </>
  );
}

function LetterEditor({ onDone }: { onDone: () => void }) {
  const { letters, t, locale } = useApp();
  const theme = useTheme();
  const [recipient, setRecipient] = useState("");
  const [body, setBody] = useState("");
  const [years, setYears] = useState<(typeof YEARS)[number]>(10);
  const [tried, setTried] = useState(false);
  const now = useMemo(() => new Date(), []);
  const openAt = yearsFrom(now, years);
  const problems = checkLetter(recipient, body, openAt, now);
  const dirty = recipient.trim() !== "" || body.trim() !== "";

  const seal = async () => {
    setTried(true);
    if (problems.length) return;
    await letters.create(recipient, body, openAt);
    onDone();
  };
  const close = () => {
    if (!dirty) return onDone();
    confirmAlert(t("letters.discardTitle"), undefined, [
      { text: t("notes.keepEditing"), style: "cancel" },
      { text: t("notes.discard"), style: "destructive", onPress: onDone },
    ]);
  };

  return (
    <Sheet visible onClose={close} title={t("letters.editorTitle")} closeLabel={t("common.cancel")}>
      <ScrollView contentContainerStyle={{ padding: S.lg, paddingBottom: S.xxxl }} keyboardShouldPersistTaps="handled">
        <View style={{ flexDirection: "row", alignItems: "center", marginBottom: S.lg }}>
          <Icon name="lock-closed" size={14} color={theme.text2} />
          <Text style={[TYPE.secondary, { color: theme.text2, marginLeft: 6 }]}>{t("notes.privateShort")}</Text>
        </View>
        <Text style={[TYPE.label, { color: theme.text, fontSize: 15, marginBottom: S.xs }]}>{t("letters.to")}</Text>
        <TextInput
          accessibilityLabel={t("letters.to")}
          placeholder={t("letters.toPlaceholder")}
          placeholderTextColor={theme.text3}
          value={recipient}
          onChangeText={setRecipient}
          maxLength={120}
          autoFocus
          style={[TYPE.title, { color: theme.text, paddingVertical: S.sm, borderBottomWidth: 1, borderColor: tried && problems.includes("no_recipient") ? theme.danger : theme.border, marginBottom: S.lg }]}
        />
        <TextInput
          accessibilityLabel={t("letters.body")}
          placeholder={t("letters.body")}
          placeholderTextColor={theme.text3}
          value={body}
          onChangeText={setBody}
          multiline
          style={[TYPE.memory, { color: theme.text, minHeight: 240, textAlignVertical: "top", backgroundColor: theme.surface2, borderRadius: RADIUS.group, borderWidth: 1, borderColor: tried && problems.includes("empty") ? theme.danger : theme.border, padding: S.lg }]}
        />
        <View style={{ marginTop: S.xl }}>
          <Options
            label={t("letters.opens")}
            options={YEARS.map((y) => ({ value: y, label: y === 1 ? t("letters.inOneYear", { date: formatDate(yearsFrom(now, y).toISOString(), locale, false) }) : t("letters.inYears", { n: y, date: formatDate(yearsFrom(now, y).toISOString(), locale, false) }) }))}
            value={years}
            onChange={setYears}
          />
        </View>
        {tried && problems.length ? <Notice kind="error">{problems.map((p) => t(`letters.problem.${p}` as MessageKey)).join(" ")}</Notice> : null}
        <P tone="secondary" size="secondary" style={{ marginBottom: S.lg }}>
          {t("letters.sealNote", { date: formatDate(openAt.toISOString(), locale, false) })}
        </P>
        <Button label={t("letters.seal")} icon="mail-outline" onPress={() => void seal()} />
      </ScrollView>
    </Sheet>
  );
}

function LetterDetail({ letter, onDone }: { letter: Letter; onDone: () => void }) {
  const { letters, t, locale } = useApp();
  const theme = useTheme();
  const [current, setCurrent] = useState(letter);
  const sealed = isSealed(current, new Date());
  const openDate = formatDate(current.open_at, locale, false);

  const openEarly = () =>
    confirmAlert(t("letters.openEarlyConfirm", { date: openDate }), undefined, [
      { text: t("common.cancel"), style: "cancel" },
      {
        text: t("letters.open"),
        onPress: () =>
          void letters.openEarly(current.id).then(() => setCurrent({ ...current, opened_at: new Date().toISOString() })),
      },
    ]);
  const remove = () =>
    confirmAlert(t("letters.deleteConfirm"), undefined, [
      { text: t("common.cancel"), style: "cancel" },
      { text: t("common.delete"), style: "destructive", onPress: () => void letters.remove(current.id).then(onDone) },
    ]);

  return (
    <Sheet visible onClose={onDone} title={t("letters.editorTitle")} closeLabel={t("common.done")}>
      <ScrollView contentContainerStyle={{ padding: S.lg, paddingBottom: S.xxxl }}>
        <Text style={[TYPE.meta, { color: theme.text3, marginBottom: S.sm }]}>{t("letters.written", { date: formatDate(current.created_at, locale, false) })}</Text>
        <Text accessibilityRole="header" style={[TYPE.title, { color: theme.text, marginBottom: S.lg }]}>
          {t("letters.forWhom", { recipient: current.recipient })}
        </Text>
        {sealed ? (
          <View style={{ alignItems: "center", paddingVertical: S.xxl }}>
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
            <View style={{ width: 24, height: 1, backgroundColor: theme.accent, marginTop: S.lg }} />
          </>
        )}
        <View style={{ marginTop: S.xl }}>
          {sealed ? <Button kind="secondary" label={t("letters.openEarly")} icon="mail-open-outline" onPress={openEarly} /> : null}
          <Button kind="danger" label={t("common.delete")} onPress={remove} />
        </View>
      </ScrollView>
    </Sheet>
  );
}
