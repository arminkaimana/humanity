import { useEffect, useState } from "react";
import { Text, View } from "react-native";
import type { MessageKey } from "../i18n";
import { MAX_QUOTA_MB, QUOTA_PRESETS_MB, SEGMENT_BITS_CHOICES, clearGuardian, quotaBytes, rankSegments } from "../logic/guardian";
import { Button, Group, Loading, Notice, Options, P, Row, Screen, SwitchRow, useTheme, confirmAlert } from "./components";
import { useApp } from "./context";
import { guardianPass } from "../platform/background";
import { formatBytes, formatDate, formatMb } from "./format";
import { useNav } from "./nav";
import { NetworkBanner } from "./NetworkBanner";
import { S, TYPE } from "./theme";

export function GuardianScreen() {
  const { t, locale, guardian, updateGuardian, syncNow, refreshGuardian, relay, relayUrl, info, guardianDb } = useApp();
  const { tab } = useNav();
  const theme = useTheme();
  const s = guardian.settings;
  const [choosing, setChoosing] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  useEffect(() => {
    if (tab === "guardian") void refreshGuardian();
  }, [tab, refreshGuardian]);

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
    confirmAlert(t("guardian.syncAnywayTitle"), conditional.map((b) => t(`guardian.blocker.${b}` as MessageKey)).join(" "), [
      { text: t("common.cancel"), style: "cancel" },
      { text: t("guardian.syncAnyway"), onPress: () => void syncNow({ ignoreConditions: true }) },
    ]);
  };

  const clear = () =>
    confirmAlert(t("guardian.clear"), t("guardian.clearConfirm"), [
      { text: t("common.cancel"), style: "cancel" },
      { text: t("common.delete"), style: "destructive", onPress: () => void clearGuardian(guardianDb).then(() => updateGuardian({ enabled: false, network: null })) },
    ]);

  const last = guardian.last;
  const peerErrors = last?.report.peers.filter((p) => p.error) ?? [];
  const errorText = guardian.error?.startsWith("network:") ? t("guardian.networkMismatch", { relay: guardian.error.slice(8), copy: s.network ?? "" }) : guardian.error;
  const used = guardian.stats?.bytes ?? 0;
  const limit = quotaBytes(s.quotaMb);
  const full = used >= limit || last?.report.quota_reached === true;
  const upper = locale === "en" || locale === "es";

  if (!s.enabled)
    return (
      <Screen title={t("guardian.title")} subtitle={<NetworkBanner />}>
        <P tone="secondary">{t("guardian.lead")}</P>
        <P tone="tertiary" size="meta">
          {t("guardian.verifiedNote")}
        </P>
        <View style={{ height: S.lg }} />
        {problem ? <Notice kind="error">{problem}</Notice> : null}
        <Button label={t("guardian.start")} icon="shield-checkmark-outline" onPress={() => void enable(true)} />
        {s.network ? (
          <View style={{ marginTop: S.xxl }}>
            <Button kind="danger" label={t("guardian.clear")} onPress={clear} />
          </View>
        ) : null}
      </Screen>
    );

  return (
    <Screen title={t("guardian.title")} subtitle={<NetworkBanner />}>
      <Group label={t("guardian.status")} upper={upper} footer={t("guardian.whenOpen")}>
        <View style={{ padding: S.lg }}>
          <Text style={[TYPE.title, { color: theme.text }]}>{t("guardian.used", { used: formatBytes(used), limit: formatMb(s.quotaMb), events: guardian.stats?.events ?? 0 })}</Text>
          <View accessibilityRole="progressbar" accessibilityValue={{ min: 0, max: 100, now: Math.min(100, Math.round((used / limit) * 100)) }} style={{ height: 4, borderRadius: 2, backgroundColor: theme.hairline, marginTop: S.md, overflow: "hidden" }}>
            <View style={{ height: 4, width: `${Math.min(100, Math.max(used > 0 ? 1 : 0, (used / limit) * 100))}%`, backgroundColor: theme.accent }} />
          </View>
          {guardian.blockers.length > 0 ? <Text style={[TYPE.secondary, { color: theme.text2, marginTop: S.md }]}>{guardian.blockers.map((b) => t(`guardian.blocker.${b}` as MessageKey)).join(" ")}</Text> : null}
          {last ? (
            <Text accessibilityLiveRegion="polite" style={[TYPE.meta, { color: theme.text3, marginTop: S.sm }]}>
              {t("guardian.lastSync", {
                date: formatDate(last.at, locale),
                stored: last.report.peers.reduce((n, p) => n + p.stored, 0),
                held: last.report.peers.reduce((n, p) => n + p.already_held, 0),
                rejected: last.report.peers.reduce((n, p) => n + p.rejected, 0),
              })}
            </Text>
          ) : null}
          {guardian.background ? (
            <Text style={[TYPE.meta, { color: theme.text3, marginTop: S.xs }]}>
              {guardian.background.outcome === "synced"
                ? t("guardian.background.synced", { date: formatDate(guardian.background.at, locale), n: guardian.background.detail })
                : guardian.background.outcome === "skipped"
                  ? t("guardian.background.skipped", { date: formatDate(guardian.background.at, locale) })
                  : t("guardian.background.failed", { date: formatDate(guardian.background.at, locale), error: guardian.background.detail })}
            </Text>
          ) : null}
          <View style={{ marginTop: S.md }}>
            {full ? <Notice kind="warning">{t("guardian.quotaReached")}</Notice> : null}
            {peerErrors.map((p) => (
              <Notice key={p.peer} kind="warning">
                {t("guardian.peerError", { peer: p.peer, error: p.error ?? "" })}
              </Notice>
            ))}
            {errorText ? <Notice kind="error">{errorText}</Notice> : null}
            {guardian.syncing ? <Loading label={t("guardian.syncing")} /> : <Button label={t("guardian.syncNow")} icon="sync-outline" onPress={sync} />}
            {__DEV__ ? <Button kind="plain" label={t("guardian.background.test")} onPress={() => void guardianPass().finally(() => void refreshGuardian())} /> : null}
          </View>
        </View>
      </Group>

      <Group label={t("guardian.conditions")} upper={upper}>
        <SwitchRow label={t("guardian.wifi")} value={s.wifiOnly} onChange={(wifiOnly) => void updateGuardian({ wifiOnly })} />
        <SwitchRow label={t("guardian.charging")} value={s.chargingOnly} onChange={(chargingOnly) => void updateGuardian({ chargingOnly })} />
      </Group>

      <Options upper={upper} label={t("guardian.quota")} value={s.quotaMb} onChange={(quotaMb) => void updateGuardian({ quotaMb })} options={QUOTA_PRESETS_MB.filter((mb) => mb <= MAX_QUOTA_MB).map((mb) => ({ value: mb, label: formatMb(mb) }))} />

      <Options
        upper={upper}
        label={t("guardian.segments")}
        footer={s.segmentBits > 0 && s.segments.length > 0 ? t("guardian.segmentChosen", { segment: s.segments[0]! + 1, n: 2 ** s.segmentBits }) : undefined}
        value={s.segmentBits}
        onChange={(bits) => void chooseSegment(bits)}
        options={SEGMENT_BITS_CHOICES.map((bits) => ({ value: bits, label: bits === 0 ? t("guardian.segment.all") : t("guardian.segment.part", { n: 2 ** bits }) }))}
      />
      {choosing ? <Loading label={t("common.loading")} /> : null}
      {s.segmentBits > 0 ? <Button kind="plain" label={t("guardian.choose")} onPress={() => void chooseSegment(s.segmentBits)} full={false} /> : null}

      <Group label={t("guardian.copy")} upper={upper} footer={t("guardian.verifiedNote")}>
        <Row label={t("guardian.stop")} icon="pause-circle-outline" onPress={() => void enable(false)} />
        <Row label={t("guardian.clear")} icon="trash-outline" destructive onPress={clear} />
      </Group>
    </Screen>
  );
}
