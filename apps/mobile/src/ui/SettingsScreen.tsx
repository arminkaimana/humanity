import { useEffect, useState } from "react";
import { Alert } from "react-native";
import { LOCALES, type Locale } from "../i18n";
import { DEFAULT_RELAY, normalizeRelayUrl } from "../logic/relay";
import { deleteDeviceKey, loadDeviceKey } from "../platform/device";
import { Button, Chips, Field, H1, H2, Meta, P, Row, Screen } from "./components";
import { useApp } from "./context";
import { NetworkBanner } from "./NetworkBanner";

const LOCALE_NAMES: Record<Locale, string> = { en: "English", ru: "Русский", es: "Español" };

export function SettingsScreen() {
  const { t, localePref, setLocalePref, relayUrl, setRelayUrl, info } = useApp();
  const [draft, setDraft] = useState(relayUrl);
  const [invalid, setInvalid] = useState(false);
  const [keyId, setKeyId] = useState<string | null>(null);
  useEffect(() => setDraft(relayUrl), [relayUrl]);
  useEffect(() => {
    loadDeviceKey().then((k) => setKeyId(k?.publicKey ?? null), () => setKeyId(null));
  }, []);

  const save = (value: string) => {
    const url = normalizeRelayUrl(value);
    setInvalid(url === null);
    if (url) void setRelayUrl(url);
  };
  const removeKey = () =>
    Alert.alert(t("settings.deviceKeyDeleteConfirm"), undefined, [
      { text: t("common.cancel"), style: "cancel" },
      { text: t("common.delete"), style: "destructive", onPress: () => void deleteDeviceKey().then(() => setKeyId(null)) },
    ]);

  return (
    <Screen>
      <H1>{t("settings.title")}</H1>
      <Chips<Locale | "system">
        label={t("settings.language")}
        value={localePref}
        onChange={(l) => void setLocalePref(l)}
        options={[{ value: "system", label: t("settings.language.system") }, ...LOCALES.map((l) => ({ value: l, label: LOCALE_NAMES[l] }))]}
      />
      <H2>{t("settings.relay")}</H2>
      <NetworkBanner />
      <Field label={t("settings.relay")} help={t("settings.relayHelp")} value={draft} onChangeText={setDraft} autoCapitalize="none" autoCorrect={false} keyboardType="url" error={invalid ? t("settings.relayInvalid") : null} />
      {info.state === "ok" ? <P muted small>{t("settings.relayNetwork", { network: info.value.network })}</P> : null}
      <Row>
        <Button label={t("settings.relaySave")} onPress={() => save(draft)} />
        {relayUrl !== DEFAULT_RELAY ? <Button kind="secondary" label={t("settings.relayReset")} onPress={() => save(DEFAULT_RELAY)} /> : null}
      </Row>
      <H2>{t("settings.deviceKey")}</H2>
      {keyId ? (
        <>
          <Meta label={t("review.authorKey")} value={keyId} mono />
          <Row>
            <Button kind="danger" label={t("settings.deviceKeyDelete")} onPress={removeKey} />
          </Row>
        </>
      ) : (
        <P muted>{t("settings.deviceKeyNone")}</P>
      )}
      <H2>{t("settings.about")}</H2>
      <P>{t("settings.aboutText")}</P>
    </Screen>
  );
}
