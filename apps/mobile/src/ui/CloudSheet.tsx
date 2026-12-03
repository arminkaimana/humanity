import { useEffect, useMemo, useState } from "react";
import { Linking, Platform, ScrollView, Text, View } from "react-native";
import type { MessageKey } from "../i18n";
import { CloudNotesError, formatRecoveryCode, normalizeRecoveryCode, openVault } from "../logic/cloudNotes";
import { enableCloud } from "../platform/cloudSetup";
import { openCloudFolder, providers, type CloudProvider, type Unavailable } from "../platform/cloud";
import { deleteNotesKey, loadNotesKey, storeNotesKey, syncedKeysStatus } from "../platform/device";
import { Button, Field, Group, Loading, Meta, Notice, P, Row, Sheet, confirmAlert, useTheme } from "./components";
import { useApp } from "./context";
import { codeLines, formatDate } from "./format";
import { MONO, RADIUS, S, TYPE } from "./theme";

export const PROVIDER_NAME: Record<CloudProvider, MessageKey> = { icloud: "cloud.icloud", test: "cloud.test" };

/** The Settings group for notes in the person's cloud. */
export function CloudGroup({ upper }: { upper: boolean }) {
  const { t, cloud, syncCloud, setCloudProvider, locale } = useApp();
  const [open, setOpen] = useState(false);
  const [showCode, setShowCode] = useState<string | null>(null);
  const [keys, setKeys] = useState<Awaited<ReturnType<typeof syncedKeysStatus>> | null>(null);
  useEffect(() => void syncedKeysStatus().then(setKeys), []);
  const status = cloud.syncing
    ? t("cloud.syncing")
    : cloud.error
      ? t(`cloud.error.${cloud.error}` as MessageKey)
      : cloud.last
        ? t("cloud.lastSync", { date: formatDate(cloud.last.at, locale) })
        : t("cloud.neverSynced");

  const turnOff = () =>
    confirmAlert(t("cloud.turnOff"), t("cloud.turnOffConfirm"), [
      { text: t("common.cancel"), style: "cancel" },
      { text: t("cloud.turnOff"), style: "destructive", onPress: () => void deleteNotesKey().then(() => setCloudProvider(null)) },
    ]);
  const reveal = () =>
    confirmAlert(t("cloud.showCode"), t("cloud.showCodeConfirm"), [
      { text: t("common.cancel"), style: "cancel" },
      { text: t("cloud.showCode"), onPress: () => void loadNotesKey().then((k) => k && setShowCode(k.code)) },
    ]);

  // Android: notes go with the phone's own backup to the person's Google account; there is nothing to turn on here.
  if (Platform.OS === "android" && !cloud.provider)
    return (
      <>
        <Group label={t("cloud.title")} upper={upper} footer={t("cloud.androidFooter")}>
          <View style={{ padding: S.lg, paddingBottom: S.sm }}>
            <P>{t("cloud.androidText")}</P>
            {keys === "no_screen_lock" ? <Notice kind="warning">{t("cloud.androidNoLock")}</Notice> : null}
          </View>
          <Row label={t("cloud.androidSettings")} icon="settings-outline" chevron onPress={() => void Linking.sendIntent("android.settings.SETTINGS").catch(() => Linking.openSettings())} />
          {providers().length > 0 ? <Row label={t("cloud.test")} icon="folder-outline" chevron onPress={() => setOpen(true)} /> : null}
        </Group>
        {open ? <CloudSetupSheet onClose={() => setOpen(false)} /> : null}
      </>
    );

  return (
    <>
      <Group label={t("cloud.title")} upper={upper} footer={Platform.OS !== "ios" ? t("cloud.footerOther") : keys === "available" ? t("cloud.footerSynced") : t("cloud.footer")}>
        {cloud.provider ? (
          <>
            <View style={{ padding: S.lg, paddingBottom: S.xs }}>
              <Meta label={t("cloud.where")} value={t(PROVIDER_NAME[cloud.provider])} />
              <Meta label={t("cloud.status")} value={status} />
            </View>
            <Row label={t("cloud.syncNow")} icon="sync-outline" onPress={() => void syncCloud()} />
            <Row label={t("cloud.showCode")} detail={Platform.OS === "ios" ? t("cloud.showCodeDetail") : undefined} icon="key-outline" onPress={reveal} />
            <Row label={t("cloud.turnOff")} icon="cloud-offline-outline" destructive onPress={turnOff} />
          </>
        ) : (
          <Row label={t("cloud.turnOn")} detail={t("cloud.turnOnDetail")} icon="cloud-upload-outline" chevron onPress={() => setOpen(true)} />
        )}
      </Group>
      {open ? <CloudSetupSheet onClose={() => setOpen(false)} /> : null}
      {showCode ? (
        <Sheet visible onClose={() => setShowCode(null)} title={t("cloud.codeTitle")} closeLabel={t("common.done")}>
          <ScrollView contentContainerStyle={{ padding: S.lg }}>
            <CodeBox code={showCode} />
            <P tone="secondary" size="secondary">
              {t("cloud.codeHelp")}
            </P>
          </ScrollView>
        </Sheet>
      ) : null}
    </>
  );
}

function CodeBox({ code }: { code: string }) {
  const theme = useTheme();
  const { t } = useApp();
  return (
    <View accessible accessibilityLabel={`${t("cloud.codeTitle")}: ${code.split("").join(" ")}`} style={{ backgroundColor: theme.surface2, borderRadius: RADIUS.group, borderWidth: 1, borderColor: theme.border, paddingVertical: S.lg, paddingHorizontal: S.md, alignItems: "center", marginBottom: S.md }}>
      <Text selectable style={{ fontFamily: MONO, fontSize: 18, letterSpacing: 1, color: theme.text, textAlign: "center" }}>
        {codeLines(formatRecoveryCode(code))}
      </Text>
    </View>
  );
}

/** Choosing where: one tap turns it on; typing the recovery code is needed only when notes exist and no code arrived. */
function CloudSetupSheet({ onClose }: { onClose: () => void }) {
  const { t, setCloudProvider } = useApp();
  const theme = useTheme();
  const [restoreFor, setRestoreFor] = useState<CloudProvider | null>(null);
  const [state, setState] = useState<Record<string, Unavailable | "ok" | "checking">>({});
  const [codeInput, setCodeInput] = useState("");
  const [working, setWorking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const list = useMemo(() => providers(), []);

  useEffect(() => {
    for (const p of list) {
      setState((s) => ({ ...s, [p]: "checking" }));
      openCloudFolder(p).then(
        (r) => setState((s) => ({ ...s, [p]: "unavailable" in r ? r.unavailable : "ok" })),
        () => setState((s) => ({ ...s, [p]: "not_signed_in" })),
      );
    }
  }, [list]);

  const choose = async (provider: CloudProvider) => {
    setError(null);
    setWorking(true);
    try {
      const r = await enableCloud(provider, setCloudProvider);
      if (r === "done") onClose();
      else if (r === "restore") setRestoreFor(provider);
      else setError(t(`cloud.error.${r}` as MessageKey));
    } catch {
      setError(t("cloud.error.failed"));
    } finally {
      setWorking(false);
    }
  };

  const restore = async (provider: CloudProvider) => {
    const code = normalizeRecoveryCode(codeInput);
    if (!code) return setError(t("cloud.error.wrong_code"));
    setWorking(true);
    setError(null);
    try {
      const r = await openCloudFolder(provider);
      if ("unavailable" in r) return setError(t(`cloud.error.${r.unavailable}` as MessageKey));
      await storeNotesKey(await openVault(r.folder, code), code);
      await setCloudProvider(provider);
      onClose();
    } catch (e) {
      setError(e instanceof CloudNotesError && (e.code === "wrong_code" || e.code === "bad_code") ? t("cloud.error.wrong_code") : t("cloud.error.failed"));
    } finally {
      setWorking(false);
    }
  };

  return (
    <Sheet visible onClose={onClose} title={t("cloud.title")} closeLabel={t("common.cancel")}>
      <ScrollView contentContainerStyle={{ padding: S.lg, paddingBottom: S.xxxl }} keyboardShouldPersistTaps="handled">
        {restoreFor ? (
          <>
            <P>{t("cloud.restoreLead", { provider: t(PROVIDER_NAME[restoreFor]) })}</P>
            <Field label={t("cloud.codeTitle")} value={codeInput} onChangeText={setCodeInput} autoCapitalize="characters" autoCorrect={false} autoComplete="off" placeholder="XXXXX-XXXXX-XXXXX-XXXXX-XXXXX-XXXXX" style={{ fontFamily: MONO }} />
            {working ? <Loading label={t("cloud.syncing")} /> : <Button label={t("cloud.restore")} icon="cloud-download-outline" onPress={() => void restore(restoreFor)} />}
          </>
        ) : (
          <>
            <P tone="secondary">{t("cloud.chooseLead")}</P>
            <Group>
              {list.map((p) => (
                <Row
                  key={p}
                  label={t(PROVIDER_NAME[p])}
                  detail={state[p] === "ok" ? t("cloud.ready") : state[p] === "checking" || !state[p] ? t("common.loading") : t(`cloud.error.${state[p]}` as MessageKey)}
                  icon={p === "icloud" ? "cloud-outline" : "folder-outline"}
                  chevron={state[p] === "ok"}
                  onPress={state[p] === "ok" && !working ? () => void choose(p) : undefined}
                />
              ))}
            </Group>
            {working ? <Loading label={t("cloud.syncing")} /> : null}
          </>
        )}
        {error ? <Notice kind="error">{error}</Notice> : null}
        <Text style={[TYPE.meta, { color: theme.text3, marginTop: S.lg }]}>{t("cloud.privacy")}</Text>
      </ScrollView>
    </Sheet>
  );
}
