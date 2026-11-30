import { useEffect, useState } from "react";
import { Alert, Switch, Text, View } from "react-native";
import type { MessageKey } from "../i18n";
import { MAX_QUOTA_MB, QUOTA_PRESETS_MB, SEGMENT_BITS_CHOICES, clearGuardian, quotaBytes, rankSegments } from "../logic/guardian";
import { Button, Card, Chips, H1, H2, Loading, Notice, P, Row, Screen, useTheme } from "./components";
import { useApp } from "./context";
import { formatBytes, formatDate, formatMb } from "./format";
import { NetworkBanner } from "./NetworkBanner";

function Toggle({ label, value, onChange }: { label: string; value: boolean; onChange: (v: boolean) => void }) {
  const theme = useTheme();
  return (
    <View style={{ flexDirection: "row", alignItems: "center", minHeight: 48, marginBottom: 6 }}>
      <Text style={{ color: theme.text, fontSize: 16, flex: 1 }}>{label}</Text>
      <Switch accessibilityLabel={label} value={value} onValueChange={onChange} trackColor={{ true: theme.accent, false: theme.border }} />
    </View>
  );
}

export function GuardianScreen() {
  const { t, locale, guardian, updateGuardian, syncNow, refreshGuardian, relay, relayUrl, info, guardianDb } = useApp();
  const s = guardian.settings;
  const [choosing, setChoosing] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  useEffect(() => {
    void refreshGuardian();
  }, [refreshGuardian]);

  /** Picks the least kept segment at `bits`, judged from the manifests the relay holds. */
  const chooseSegment = async (bits: number) => {
    if (bits === 0) return updateGuardian({ segmentBits: 0, segments: [] });
    setChoosing(true);
    try {
      const manifests = await relay.listManifests().catch(() => []);
      await updateGuardian({ segmentBits: bits, segments: [rankSegments(bits, manifests)[0]!] });
    } finally {
      setChoosing(false);
    }
  };

  const enable = async (on: boolean) => {
    setProblem(null);
    if (!on) return updateGuardian({ enabled: false });
    if (info.state !== "ok") return setProblem(info.state === "error" ? info.error : t("common.loading"));
    const network = info.value.network;
    if (s.network && s.network !== network) return setProblem(t("guardian.networkMismatch", { relay: network, copy: s.network }));
    await updateGuardian({ enabled: true, network, relays: [relayUrl] });
    if (s.segmentBits > 0 && s.segments.length === 0) await chooseSegment(s.segmentBits);
  };

  const sync = () => {
    const conditional = guardian.blockers.filter((b) => b === "needs_wifi" || b === "needs_charging");
    if (conditional.length === 0) return void syncNow();
    Alert.alert(t("guardian.syncAnywayTitle"), conditional.map((b) => t(`guardian.blocker.${b}` as MessageKey)).join(" "), [
      { text: t("common.cancel"), style: "cancel" },
      { text: t("guardian.syncAnyway"), onPress: () => void syncNow({ ignoreConditions: true }) },
    ]);
  };

  const clear = () =>
    Alert.alert(t("guardian.clearConfirm"), undefined, [
      { text: t("common.cancel"), style: "cancel" },
      {
        text: t("common.delete"),
        style: "destructive",
        onPress: () => void clearGuardian(guardianDb).then(() => updateGuardian({ enabled: false, network: null })),
      },
    ]);

  const last = guardian.last;
  const peerErrors = last?.report.peers.filter((p) => p.error) ?? [];
  const errorText = guardian.error?.startsWith("network:") ? t("guardian.networkMismatch", { relay: guardian.error.slice(8), copy: s.network ?? "" }) : guardian.error;

  return (
    <Screen>
      <H1>{t("guardian.title")}</H1>
      <NetworkBanner />
      <P>{t("guardian.lead")}</P>
      <Toggle label={t("guardian.enable")} value={s.enabled} onChange={(v) => void enable(v)} />
      {problem ? <Notice kind="error">{problem}</Notice> : null}
      <Chips label={t("guardian.quota")} value={s.quotaMb} onChange={(quotaMb) => void updateGuardian({ quotaMb })} options={QUOTA_PRESETS_MB.filter((mb) => mb <= MAX_QUOTA_MB).map((mb) => ({ value: mb, label: formatMb(mb) }))} />
      <Toggle label={t("guardian.wifi")} value={s.wifiOnly} onChange={(wifiOnly) => void updateGuardian({ wifiOnly })} />
      <Toggle label={t("guardian.charging")} value={s.chargingOnly} onChange={(chargingOnly) => void updateGuardian({ chargingOnly })} />
      <Chips
        label={t("guardian.segments")}
        value={s.segmentBits}
        onChange={(bits) => void chooseSegment(bits)}
        options={SEGMENT_BITS_CHOICES.map((bits) => ({ value: bits, label: bits === 0 ? t("guardian.segment.all") : t("guardian.segment.part", { n: 2 ** bits }) }))}
      />
      {choosing ? <Loading label={t("common.loading")} /> : null}
      {s.segmentBits > 0 && s.segments.length > 0 ? (
        <Row>
          <P muted small>
            {t("guardian.segmentChosen", { segment: s.segments[0]! + 1, n: 2 ** s.segmentBits })}
          </P>
          <Button kind="secondary" label={t("guardian.choose")} onPress={() => void chooseSegment(s.segmentBits)} />
        </Row>
      ) : null}

      {s.enabled ? (
        <Card>
          <H2>{t("guardian.title")}</H2>
          <P>{t("guardian.used", { used: formatBytes(guardian.stats?.bytes ?? 0), limit: formatMb(s.quotaMb), events: guardian.stats?.events ?? 0 })}</P>
          {guardian.blockers.length > 0 ? <P muted>{guardian.blockers.map((b) => t(`guardian.blocker.${b}` as MessageKey)).join(" ")}</P> : null}
          {last ? (
            <P muted small>
              {t("guardian.lastSync", {
                date: formatDate(last.at, locale),
                stored: last.report.peers.reduce((n, p) => n + p.stored, 0),
                held: last.report.peers.reduce((n, p) => n + p.already_held, 0),
                rejected: last.report.peers.reduce((n, p) => n + p.rejected, 0),
              })}
            </P>
          ) : null}
          {last?.report.quota_reached || (guardian.stats && guardian.stats.bytes >= quotaBytes(s.quotaMb)) ? <Notice kind="warning">{t("guardian.quotaReached")}</Notice> : null}
          {peerErrors.map((p) => (
            <Notice key={p.peer} kind="warning">
              {t("guardian.peerError", { peer: p.peer, error: p.error ?? "" })}
            </Notice>
          ))}
          {errorText ? <Notice kind="error">{errorText}</Notice> : null}
          {guardian.syncing ? <Loading label={t("guardian.syncing")} /> : <Button label={t("guardian.syncNow")} onPress={sync} />}
        </Card>
      ) : null}
      <P muted small>
        {t("guardian.verifiedNote")}
      </P>
      <P muted small>
        {t("guardian.whenOpen")}
      </P>
      {s.network ? (
        <Row>
          <Button kind="danger" label={t("guardian.clear")} onPress={clear} />
        </Row>
      ) : null}
    </Screen>
  );
}
