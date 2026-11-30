import { client, config } from "../api";
import { useI18n } from "../i18n";
import { useLoad } from "../lib/useLoad";
import { groupHex } from "../lib/text";
import { CopyButton, ErrorNotice, Loading, formatDate, formatNumber } from "../components/common";

function Command({ text }: { text: string }) {
  return (
    <div className="command">
      <pre>
        <code>{text}</code>
      </pre>
      <CopyButton value={text} />
    </div>
  );
}

/** Participation page (Specification Section 49): how to become a Witness or a Guardian, and who has offered to. */
export default function Join() {
  const { t, locale } = useI18n();
  const repo = config.repositoryUrl?.replace(/\/+$/, "");
  const doc = (path: string) => (repo ? <a href={`${repo}/blob/main/${path}`} rel="noopener noreferrer">{path}</a> : <code>{path}</code>);
  const inv = useLoad(() => client.invitation());
  const cands = useLoad(() => client.witnessCandidacies());
  const guards = useLoad(() => client.enrolledGuardians());
  const network = typeof location !== "undefined" ? location.origin : "https://<network>";
  const pinned = config.pinnedGenesisHash;

  return (
    <section className="page narrow">
      <h1>{t("join.title")}</h1>
      <p className="lead">{t("join.intro")}</p>

      {inv.state === "loading" && <Loading />}
      {inv.state === "error" && <ErrorNotice error={inv.error} onRetry={inv.reload} />}
      {inv.state === "ok" && (
        <>
          {inv.value.environment === "staging" && <p className="notice notice-warning">{t("join.preview", { network: inv.value.network_id })}</p>}
          {(inv.value.environment === "development" || inv.value.environment === "test") && <p className="notice notice-warning">{t("join.devnet", { network: inv.value.network_id })}</p>}
          <h2>{t("join.state")}</h2>
          <dl className="details">
            <div className="field-row">
              <dt>{t("net.networkId")}</dt>
              <dd className="mono">{inv.value.network_id}</dd>
            </div>
            <div className="field-row">
              <dt>{t("net.genesisHash")}</dt>
              <dd>
                <span className="mono break">{groupHex(inv.value.genesis_hash, 8)}</span>
                <p className="small muted">{pinned && pinned === inv.value.genesis_hash ? t("join.hashPinned") : t("join.hashWarning")}</p>
              </dd>
            </div>
            <div className="field-row">
              <dt>{t("net.epoch")}</dt>
              <dd>{formatNumber(inv.value.current_epoch.epoch, locale)}</dd>
            </div>
            <div className="field-row">
              <dt>{t("net.witnesses")}</dt>
              <dd>
                {t("net.witnessesValue", { n: inv.value.current_epoch.witness_key_ids.length, q: inv.value.current_epoch.witness_quorum })}
                <p className="small muted">{t("join.withCandidacy", { n: inv.value.current_epoch.witnesses_with_public_candidacy })}</p>
              </dd>
            </div>
            <div className="field-row">
              <dt>{t("join.openCandidacies")}</dt>
              <dd>{formatNumber(inv.value.witness.candidacies, locale)}</dd>
            </div>
            <div className="field-row">
              <dt>{t("join.announcedGuardians")}</dt>
              <dd>{t("join.guardiansValue", { n: inv.value.guardian.announced, v: inv.value.guardian.with_consistent_receipts })}</dd>
            </div>
          </dl>
        </>
      )}

      <h2 id="guardian">{t("join.guardian.title")}</h2>
      <p>{t("join.guardian.p1")}</p>
      <ol className="steps">
        <li>{t("join.step.install")}</li>
        <li>
          {t("join.guardian.step2")}
          <Command text={`humanity join guardian --network ${network} --genesis-hash ${inv.state === "ok" ? inv.value.genesis_hash : "<hash>"} --dir ./humanity-guardian`} />
        </li>
        <li>
          {t("join.guardian.step3")}
          <Command text="cd humanity-guardian && humanity sync --config guardian.json && humanity guardian start --config guardian.json" />
        </li>
        <li>{t("join.guardian.step4")}</li>
      </ol>
      <p>{t("join.guide")} {doc("docs/participants/GUARDIAN_GUIDE.md")}</p>

      <h2 id="witness">{t("join.witness.title")}</h2>
      <p>{t("join.witness.p1")}</p>
      <p>{t("join.witness.p2")}</p>
      <ol className="steps">
        <li>{t("join.step.install")}</li>
        <li>
          {t("join.witness.step2")}
          <Command
            text={`humanity join witness --network ${network} \\\n  --genesis-hash ${inv.state === "ok" ? inv.value.genesis_hash : "<hash>"} \\\n  --dir ./humanity-witness --endpoint https://witness.example.org \\\n  --jurisdiction NL --provider "Your hosting provider" \\\n  --organization-type library_or_archive --conflicts none --docker`}
          />
        </li>
        <li>{t("join.witness.step3")}</li>
        <li>{t("join.witness.step4")}</li>
        <li>{t("join.witness.step5")}</li>
      </ol>
      <p>
        {t("join.guide")} {doc("docs/participants/WITNESS_GUIDE.md")}
      </p>
      <p className="notice notice-quiet">{t("join.honest")}</p>

      <h2>{t("join.candidacies")}</h2>
      {cands.state === "loading" && <Loading />}
      {cands.state === "error" && <ErrorNotice error={cands.error} onRetry={cands.reload} />}
      {cands.state === "ok" &&
        (cands.value.length === 0 ? (
          <p className="empty">{t("join.noCandidacies")}</p>
        ) : (
          <ul className="plain participant-list">
            {cands.value.map((c) => {
              const r = c.candidacy.record;
              return (
                <li key={c.key_id}>
                  <p>
                    <strong>{r.operator.name ?? t("join.unnamed")}</strong>
                    <span className={c.authorized_in_current_epoch ? "tag" : "tag tag-muted"}>{c.authorized_in_current_epoch ? t("join.authorized") : r.status === "withdrawn" ? t("join.withdrawn") : t("join.underReview")}</span>
                  </p>
                  <p className="small">
                    {t(`join.org.${r.operator.organization_type}` as never)} · {r.operator.jurisdiction} · {r.operator.infrastructure_provider}
                  </p>
                  <p className="small mono break">{groupHex(c.key_id, 8)}</p>
                  <p className="small muted">
                    {t("join.fingerprints", { n: r.fingerprint_urls.length })} · {t("join.conflicts")}: {r.conflicts} · {formatDate(c.received_at, locale)}
                  </p>
                </li>
              );
            })}
          </ul>
        ))}

      <h2>{t("join.guardians")}</h2>
      <p className="small muted">{t("net.selfReportedNote")}</p>
      {guards.state === "loading" && <Loading />}
      {guards.state === "error" && <ErrorNotice error={guards.error} onRetry={guards.reload} />}
      {guards.state === "ok" &&
        (guards.value.length === 0 ? (
          <p className="empty">{t("join.noGuardians")}</p>
        ) : (
          <ul className="plain participant-list">
            {guards.value.map((g) => (
              <li key={g.guardian_key_id}>
                <p>
                  <strong>{g.label ?? t("join.unnamed")}</strong>
                  <span className="tag tag-muted">{t(`join.kind.${g.kind}` as never)}</span>
                  {g.receipt_consistent === 1 && <span className="tag">{t("join.consistent", { h: g.last_verified_height ?? 0 })}</span>}
                  {g.receipt_consistent === 0 && <span className="tag tag-muted">{t("join.inconsistent")}</span>}
                </p>
                <p className="small">
                  {g.region ?? ""} {g.endpoint ? <span className="mono break">{g.endpoint}</span> : null}
                </p>
                <p className="small muted">{g.last_receipt_at ? t("join.lastReceipt", { date: formatDate(g.last_receipt_at, locale, true) }) : t("join.noReceipt")}</p>
              </li>
            ))}
          </ul>
        ))}
    </section>
  );
}
