import { useI18n } from "../i18n";
import { relayInfo, relayStats, timestampCommitments } from "../relay";
import { useLoad } from "../lib/useLoad";
import { ErrorNotice, Field, Loading, NetworkNotice, formatBytes, formatDate, formatNumber } from "../components/common";

export default function Network() {
  const { t, locale } = useI18n();
  const data = useLoad(async () => ({ info: await relayInfo(), stats: await relayStats(), commitments: await timestampCommitments() }), []);
  if (data.state === "loading") return <section className="page narrow"><Loading /></section>;
  if (data.state === "error") return <section className="page narrow"><ErrorNotice error={data.error} onRetry={data.reload} /></section>;
  const { info, stats, commitments } = data.value;
  return (
    <section className="page narrow">
      <h1>{t("network.title")}</h1>
      <NetworkNotice network={info.network} />
      <p className="lead">{t("network.lead")}</p>
      <h2>{t("network.relay")}</h2>
      <dl>
        <Field label={t("network.name")} value={info.network} mono />
        <Field label={t("network.software")} value={info.software} />
        <Field label={t("network.accepts")} value={info.accepts_submissions ? t("common.yes") : t("common.no")} />
        <Field label={t("network.policy")} value={info.policy} />
        <Field label={t("network.retention")} value={info.retention} />
        <Field
          label={t("network.minDifficulty")}
          value={Object.entries(info.min_difficulty)
            .map(([k, v]) => `${k}: ${v}`)
            .join(", ")}
        />
        <Field label={t("network.filterLists")} value={info.filter_lists.length ? info.filter_lists.join(", ") : "—"} mono={info.filter_lists.length > 0} />
      </dl>
      <h2>{t("network.held")}</h2>
      <dl>
        <Field label={t("network.events")} value={formatNumber(stats.events, locale)} />
        <Field label={t("network.memories")} value={formatNumber(stats.by_kind.memory ?? 0, locale)} />
        <Field label={t("network.withheld")} value={formatNumber(stats.withheld, locale)} />
        <Field label={t("network.size")} value={formatBytes(stats.bytes, locale)} />
      </dl>
      <h2>{t("network.timestamps")}</h2>
      {commitments.length === 0 ? (
        <p className="muted">{t("network.noTimestamps")}</p>
      ) : (
        <dl>
          {commitments.map((c) => (
            <Field key={c.root} label={formatDate(c.created_at, locale, true)} value={`${t("network.commitment", { count: c.count, status: c.status })}${c.bitcoin_block_height ? ` · #${c.bitcoin_block_height}` : ""}`} />
          ))}
        </dl>
      )}
    </section>
  );
}
