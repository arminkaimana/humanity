import { useEffect, useState } from "react";
import { View } from "react-native";
import { LOCALES, type Locale } from "../i18n";
import { DEFAULT_RELAY, normalizeRelayUrl } from "../logic/relay";
import { deleteDeviceKey, loadDeviceKey } from "../platform/device";
import { Button, Field, Group, Meta, Options, P, Row, Screen, confirmAlert } from "./components";
import { useApp } from "./context";
import { useNav } from "./nav";
import { NetworkBanner } from "./NetworkBanner";
import { S } from "./theme";
import { ReceiveSheet, SendSheet } from "./TransferSheets";
import { CloudGroup } from "./CloudSheet";
import { Linking } from "react-native";
import { askForNotifications, notifyPermission, type NotifyPermission } from "../platform/notify";

/** Notifications for new messages and opened letters: local only, checked by the phone itself. */
function NotificationsGroup({ upper }: { upper: boolean }) {
  const { t } = useApp();
  const { tab } = useNav();
  const [p, setP] = useState<NotifyPermission | null>(null);
  useEffect(() => {
    if (tab === "settings") void notifyPermission().then(setP);
  }, [tab]);
  return (
    <Group label={t("settings.notifications")} upper={upper} footer={t("settings.notificationsDetail")}>
      {p === "granted" ? <Row label={t("settings.notifications")} value="✓" icon="notifications-outline" /> : null}
      {p === "undetermined" ? <Row label={t("settings.notifications")} icon="notifications-outline" chevron onPress={() => void askForNotifications().then(() => notifyPermission().then(setP))} /> : null}
      {p === "denied" ? <Row label={t("settings.notificationsOff")} icon="notifications-off-outline" chevron onPress={() => void Linking.openSettings()} /> : null}
    </Group>
  );
}

const LOCALE_NAMES: Record<Locale, string> = { en: "English", ru: "Русский", es: "Español" };

export function SettingsScreen() {
  const { t, locale, localePref, setLocalePref, relayUrl, setRelayUrl, info, dataChanged } = useApp();
  const [transfer, setTransfer] = useState<"send" | "receive" | null>(null);
  const { tab } = useNav();
  const [draft, setDraft] = useState(relayUrl);
  const [invalid, setInvalid] = useState(false);
  const [keyId, setKeyId] = useState<string | null>(null);
  const upper = locale === "en" || locale === "es";
  useEffect(() => setDraft(relayUrl), [relayUrl]);
  useEffect(() => {
    if (tab === "settings") loadDeviceKey().then((k) => setKeyId(k?.publicKey ?? null), () => setKeyId(null));
  }, [tab]);

  const save = (value: string) => {
    const url = normalizeRelayUrl(value);
    setInvalid(url === null);
    if (url) void setRelayUrl(url);
  };
  const removeKey = () =>
    confirmAlert(t("settings.deviceKeyDelete"), t("settings.deviceKeyDeleteConfirm"), [
      { text: t("common.cancel"), style: "cancel" },
      { text: t("common.delete"), style: "destructive", onPress: () => void deleteDeviceKey().then(() => setKeyId(null)) },
    ]);

  return (
    <Screen title={t("settings.title")}>
      <Options<Locale | "system">
        upper={upper}
        label={t("settings.language")}
        value={localePref}
        onChange={(l) => void setLocalePref(l)}
        options={[{ value: "system", label: t("settings.language.system") }, ...LOCALES.map((l) => ({ value: l, label: LOCALE_NAMES[l] }))]}
      />

      <Group label={t("settings.relay")} upper={upper} footer={t("settings.relayHelp")}>
        <View style={{ padding: S.lg, paddingBottom: S.sm }}>
          <NetworkBanner />
          <Field label={t("settings.relay")} value={draft} onChangeText={setDraft} autoCapitalize="none" autoCorrect={false} keyboardType="url" error={invalid ? t("settings.relayInvalid") : null} footer={info.state === "ok" ? t("settings.relayNetwork", { network: info.value.network }) : undefined} />
          <Button label={t("settings.relaySave")} disabled={draft.trim() === relayUrl} onPress={() => save(draft)} />
          {relayUrl !== DEFAULT_RELAY ? <Button kind="plain" label={t("settings.relayReset")} onPress={() => save(DEFAULT_RELAY)} /> : null}
        </View>
      </Group>

      <Group label={t("settings.deviceKey")} upper={upper}>
        {keyId ? (
          <View style={{ padding: S.lg, paddingBottom: S.xs }}>
            <Meta label={t("review.authorKey")} value={keyId} mono />
          </View>
        ) : (
          <View style={{ padding: S.lg, paddingBottom: S.xs }}>
            <P tone="secondary">{t("settings.deviceKeyNone")}</P>
          </View>
        )}
        {keyId ? <Row label={t("settings.deviceKeyDelete")} icon="trash-outline" destructive onPress={removeKey} /> : null}
      </Group>

      <CloudGroup upper={upper} />

      <NotificationsGroup upper={upper} />

      <Group label={t("settings.transfer")} upper={upper} footer={t("transfer.footer")}>
        <Row label={t("transfer.send")} icon="arrow-up-circle-outline" chevron onPress={() => setTransfer("send")} />
        <Row label={t("transfer.receive")} icon="arrow-down-circle-outline" chevron onPress={() => setTransfer("receive")} />
      </Group>

      <Group label={t("settings.about")} upper={upper}>
        <View style={{ padding: S.lg, paddingBottom: S.xs }}>
          <P>{t("settings.aboutText")}</P>
        </View>
      </Group>
      {transfer === "send" ? <SendSheet onClose={() => setTransfer(null)} /> : null}
      {transfer === "receive" ? (
        <ReceiveSheet
          onClose={(changed) => {
            setTransfer(null);
            if (changed) {
              dataChanged();
              loadDeviceKey().then((k) => setKeyId(k?.publicKey ?? null), () => setKeyId(null));
            }
          }}
        />
      ) : null}
    </Screen>
  );
}
