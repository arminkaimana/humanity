import { useEffect, useState } from "react";
import { AccessibilityInfo, ScrollView, Text, View } from "react-native";
import type { MessageKey } from "../i18n";
import { TransferError, applyPersonal, collectPersonal, newTransferCode, normalizeTransferCode, openTransfer, sealTransfer, type ApplySummary } from "../logic/transfer";
import { Messenger } from "@humanity/messenger";
import { SqlMessengerStore } from "../logic/messengerStore";
import { adoptLetterKey, deviceKeySecret, letterKeySecret, loadDeviceKey, pickTextFile, shareTextFile, storeDeviceKey, storeMessagingKey } from "../platform/device";
import { Button, Field, Group, Loading, Notice, P, Sheet, SwitchRow, useTheme, confirmAlert } from "./components";
import { useApp } from "./context";
import { MONO, RADIUS, S, TYPE } from "./theme";

/** Lets the spinner paint before the heavy key derivation blocks the JavaScript thread for a moment. */
const afterPaint = () => new Promise((r) => setTimeout(r, 60));

export function SendSheet({ onClose }: { onClose: () => void }) {
  const { t, personalDb } = useApp();
  const theme = useTheme();
  const [hasKey, setHasKey] = useState(false);
  const [includeKey, setIncludeKey] = useState(false);
  const [working, setWorking] = useState(false);
  const [result, setResult] = useState<{ code: string; file: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    loadDeviceKey().then((k) => setHasKey(k !== null), () => setHasKey(false));
  }, []);

  const create = async () => {
    setWorking(true);
    setError(null);
    try {
      await afterPaint();
      const code = newTransferCode();
      const data = await collectPersonal(personalDb, includeKey ? await deviceKeySecret() : null, new Date(), await letterKeySecret());
      setResult({ code, file: sealTransfer(data, code) });
      AccessibilityInfo.announceForAccessibility(t("transfer.codeLabel"));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setWorking(false);
    }
  };
  const share = () => void shareTextFile(`humanity-transfer-${new Date().toISOString().slice(0, 10)}.json`, result!.file, "application/json").catch((e: Error) => setError(e.message));

  return (
    <Sheet visible onClose={onClose} title={t("transfer.send")} closeLabel={result ? t("common.done") : t("common.cancel")}>
      <ScrollView contentContainerStyle={{ padding: S.lg, paddingBottom: S.xxxl }}>
        <P tone="secondary" style={{ marginBottom: S.lg }}>{t("transfer.sendLead")}</P>
        {!result ? (
          <>
            {hasKey ? (
              <Group>
                <SwitchRow label={t("transfer.includeKey")} detail={t("transfer.includeKeyDetail")} value={includeKey} onChange={setIncludeKey} />
              </Group>
            ) : null}
            {working ? <Loading label={t("transfer.working")} /> : <Button label={t("transfer.create")} icon="lock-closed-outline" onPress={() => void create()} />}
          </>
        ) : (
          <>
            <Text style={[TYPE.label, { color: theme.text, fontSize: 15, marginBottom: S.sm }]}>{t("transfer.codeLabel")}</Text>
            <View accessible accessibilityLabel={`${t("transfer.codeLabel")}: ${result.code.split("").join(" ")}`} style={{ backgroundColor: theme.surface2, borderRadius: RADIUS.group, borderWidth: 1, borderColor: theme.border, paddingVertical: S.lg, alignItems: "center", marginBottom: S.sm }}>
              <Text selectable style={{ fontFamily: MONO, fontSize: 22, letterSpacing: 1, color: theme.text }}>
                {result.code}
              </Text>
            </View>
            <P tone="secondary" size="secondary" style={{ marginBottom: S.lg }}>{t("transfer.codeHelp")}</P>
            <Button label={t("transfer.share")} icon="share-outline" onPress={share} />
          </>
        )}
        {error ? <Notice kind="error">{t("common.error", { message: error })}</Notice> : null}
      </ScrollView>
    </Sheet>
  );
}

export function ReceiveSheet({ onClose }: { onClose: (changed: boolean) => void }) {
  const { t, personalDb, reopenMessenger } = useApp();
  const [file, setFile] = useState<{ name: string; text: string } | null>(null);
  const [code, setCode] = useState("");
  const [working, setWorking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<ApplySummary | null>(null);

  const choose = async () => {
    setError(null);
    try {
      const f = await pickTextFile();
      if (f) setFile(f);
    } catch (e) {
      setError(t("transfer.error.other", { message: (e as Error).message }));
    }
  };

  const askKey = (secret: string) =>
    loadDeviceKey().then((existing) => {
      if (existing?.secretKey === secret) return;
      confirmAlert(t("transfer.keyTitle"), existing ? t("transfer.keyReplace") : t("transfer.includeKeyDetail"), [
        { text: t("transfer.keySkip"), style: "cancel" },
        { text: t("transfer.keyUse"), style: existing ? "destructive" : "default", onPress: () => void storeDeviceKey(secret) },
      ]);
    });

  const open = async () => {
    if (!file) return;
    setError(null);
    if (!normalizeTransferCode(code)) return setError(t("transfer.error.bad_code"));
    setWorking(true);
    try {
      await afterPaint();
      const data = openTransfer(file.text, code);
      const summary = await applyPersonal(personalDb, data);
      setDone(summary);
      AccessibilityInfo.announceForAccessibility(t("transfer.done", { notes: summary.notes, letters: summary.letters, held: summary.held }));
      if (data.letter_key) await adoptLetterKey(data.letter_key);
      if (data.messaging_key && (await Messenger.adoptIdentity(new SqlMessengerStore(personalDb), data.messaging_key))) {
        await storeMessagingKey(data.messaging_key);
        reopenMessenger();
      }
      if (data.device_key) await askKey(data.device_key);
    } catch (e) {
      setError(e instanceof TransferError ? t(`transfer.error.${e.code}` as MessageKey) : t("transfer.error.other", { message: (e as Error).message }));
    } finally {
      setWorking(false);
    }
  };

  return (
    <Sheet visible onClose={() => onClose(done !== null)} title={t("transfer.receive")} closeLabel={done ? t("common.done") : t("common.cancel")}>
      <ScrollView contentContainerStyle={{ padding: S.lg, paddingBottom: S.xxxl }} keyboardShouldPersistTaps="handled">
        {done ? (
          <Notice>{t("transfer.done", { notes: done.notes, letters: done.letters, held: done.held })}</Notice>
        ) : (
          <>
            <Button kind={file ? "secondary" : "primary"} icon="document-outline" label={file ? t("transfer.chosen", { name: file.name }) : t("transfer.choose")} onPress={() => void choose()} />
            {file ? (
              <View style={{ marginTop: S.lg }}>
                <Field label={t("transfer.codeInput")} value={code} onChangeText={setCode} autoCapitalize="characters" autoCorrect={false} autoComplete="off" placeholder="XXXX-XXXX-XXXX-XXXX-XXXX" style={{ fontFamily: MONO, letterSpacing: 1 }} />
                {working ? <Loading label={t("transfer.opening")} /> : <Button label={t("transfer.open")} disabled={code.trim() === ""} onPress={() => void open()} />}
              </View>
            ) : null}
          </>
        )}
        {error ? <Notice kind="error">{error}</Notice> : null}
      </ScrollView>
    </Sheet>
  );
}
