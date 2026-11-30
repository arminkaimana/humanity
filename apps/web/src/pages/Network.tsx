import type { ReactNode } from "react";
import { loadStatus } from "../api";
import { useI18n } from "../i18n";
import { useLoad } from "../lib/useLoad";
import { groupHex } from "../lib/text";
import { ErrorNotice, Loading, formatDate, formatNumber } from "../components/common";

function Row({ label, children, kind }: { label: string; children: ReactNode; kind?: "self" | "verified" }) {
  const { t } = useI18n();
  return (
    <div className="field-row">
      <dt>
        {label}
        {kind && <span className={kind === "self" ? "tag tag-muted" : "tag"}>{kind === "self" ? t("net.selfReported") : t("net.verified")}</span>}
      </dt>
      <dd>{children}</dd>
    </div>
  );
}

export default function Network() {
  const { t, locale } = useI18n();
  const st = useLoad(() => loadStatus(true));
  const nr = <span className="muted">{t("common.notReported")}</span>;
  const n = (v: number | undefined) => (v === undefined ? nr : formatNumber(v, locale));

  return (
    <section className="page narrow">
      <h1>{t("net.title")}</h1>
      <p className="lead">{t("net.intro")}</p>
      {st.state === "loading" && <Loading />}
      {st.state === "error" && <ErrorNotice error={st.error} onRetry={st.reload} />}
      {st.state === "ok" &&
        (() => {
          const s = st.value;
          return (
            <>
              {s.moderation_centralization_warning && (
                <p className="notice notice-warning" lang="en">
                  {s.moderation_centralization_warning}
                </p>
              )}
              <h2>{t("net.trust")}</h2>
              <dl className="details">
                <Row label={t("net.networkId")}>{s.network_id ? <span className="mono">{s.network_id}</span> : nr}</Row>
                <Row label={t("net.genesisHash")}>{s.genesis_hash ? <span className="mono break">{groupHex(s.genesis_hash, 8)}</span> : nr}</Row>
                <Row label={t("net.protocol")}>{n(s.protocol_version)}</Row>
                <Row label={t("net.epoch")}>{n(s.governance_epoch)}</Row>
                <Row label={t("net.witnesses")}>{s.witnesses !== undefined && s.witness_quorum !== undefined ? t("net.witnessesValue", { n: s.witnesses, q: s.witness_quorum }) : nr}</Row>
                <Row label={t("net.modOps")}>{n(s.moderation_operators)}</Row>
              </dl>

              <h2>{t("net.archive")}</h2>
              <dl className="details">
                <Row label={t("net.messages")}>{n(s.finalized_messages)}</Row>
                <Row label={t("net.blocks")}>{n(s.certified_blocks)}</Row>
                <Row label={t("net.languages")}>{n(s.languages)}</Row>
                <Row label={t("net.countries")}>{n(s.countries_disclosed)}</Row>
                <Row label={t("net.head")}>
                  {s.head?.height ? t("net.headValue", { height: s.head.height, date: formatDate(s.head.created_at, locale, true) }) : s.head ? t("net.headNone") : nr}
                </Row>
                <Row label={t("net.bitcoin")}>
                  {s.latest_bitcoin_timestamp ? t("net.bitcoinValue", { date: s.latest_bitcoin_timestamp.date ?? "", status: s.latest_bitcoin_timestamp.status ?? "" }) : t("common.none")}
                </Row>
                <Row label={t("net.archiveSize")}>{s.archive_size_bytes !== undefined ? `${formatNumber(Math.round(s.archive_size_bytes / 1024), locale)} KiB` : nr}</Row>
                <Row label={t("net.snapshot")}>{s.latest_snapshot?.snapshot_hash ? <span className="mono break">{s.latest_snapshot.snapshot_hash}</span> : nr}</Row>
              </dl>

              <h2>{t("net.copies")}</h2>
              <dl className="details">
                <Row label={t("net.guardiansFull")} kind="self">{n(s.guardians?.full_self_reported)}</Row>
                <Row label={t("net.guardiansPartial")} kind="self">{n(s.guardians?.partial_self_reported)}</Row>
                <Row label={t("net.guardiansVerified")} kind="verified">{n(s.guardians?.with_consistent_receipts)}</Row>
                <Row label={t("net.deposit")} kind="verified">
                  {s.latest_verified_deposit ? `${s.latest_verified_deposit.institution ?? ""} · ${formatDate(s.latest_verified_deposit.verified_at ?? s.latest_verified_deposit.deposited_at, locale)}` : t("common.none")}
                </Row>
                <Row label={t("net.external")}>{nr}</Row>
              </dl>
              <p className="muted small">{t("net.selfReportedNote")}</p>

              <h2>{t("net.recovery")}</h2>
              <dl className="details">
                <Row label={t("net.genesisTest")}>
                  <strong>{s.genesis_test?.status ?? t("net.genesisTestNot")}</strong>
                  {s.genesis_test?.date ? ` · ${formatDate(s.genesis_test.date, locale)}` : ""}
                </Row>
                <Row label={t("net.lastRecovery")}>{s.last_recovery_exercise ? formatDate(s.last_recovery_exercise, locale) : t("common.none")}</Row>
                <Row label={t("net.window")}>{s.withdrawal_window_hours !== undefined ? t("net.windowValue", { hours: s.withdrawal_window_hours }) : nr}</Row>
                <Row label={t("net.publication")}>{s.publication_paused === undefined ? nr : s.publication_paused ? t("net.publicationPaused") : t("net.publicationActive")}</Row>
              </dl>
              <p className="muted small">{t("net.genesisTestHint")}</p>
            </>
          );
        })()}
    </section>
  );
}
