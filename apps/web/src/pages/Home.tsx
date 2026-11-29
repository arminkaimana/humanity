import type { MessageSummary } from "@humanity/sdk";
import { client, loadStatus, type NetworkStatus } from "../api";
import { useI18n } from "../i18n";
import { Link } from "../router";
import { Loading, MessageList, formatNumber } from "../components/common";
import { useLoad } from "../lib/useLoad";

async function distantMessages(): Promise<MessageSummary[]> {
  const pages = await Promise.all([3000, 2500, 2200].map((y) => client.messages({ recipient_year: y, limit: 2 })));
  return pages.flatMap((p) => p.items).slice(0, 4);
}

export default function Home() {
  const { t, locale } = useI18n();
  const recent = useLoad(() => client.messages({ limit: 4 }).then((p) => p.items));
  const distant = useLoad(distantMessages);
  const status = useLoad<NetworkStatus>(() => loadStatus());

  const stat = (label: string, value: number | undefined, note?: string) => (
    <div className="stat">
      <dt>{label}</dt>
      <dd>
        {value === undefined ? <span className="muted">{t("common.notReported")}</span> : formatNumber(value, locale)}
        {note && <span className="stat-note">{note}</span>}
      </dd>
    </div>
  );

  return (
    <>
      <section className="hero">
        <div className="hero-inner">
          <h1>{t("home.title")}</h1>
          <p className="lead">{t("home.subtitle")}</p>
          <div className="cta-row">
            <Link className="button button-primary" href="/write">
              {t("home.ctaWrite")}
            </Link>
            <Link className="button button-secondary" href="/explore">
              {t("home.ctaExplore")}
            </Link>
          </div>
        </div>
      </section>

      <div className="page">
        <section className="section" aria-labelledby="mission">
          <h2 id="mission">{t("home.mission.title")}</h2>
          <p>{t("home.mission.p1")}</p>
          <p>{t("home.mission.p2")}</p>
          <p className="emphasis">{t("home.mission.p3")}</p>
        </section>

        <section className="section" aria-labelledby="how">
          <h2 id="how">{t("home.how.title")}</h2>
          <ol className="steps">
            <li>{t("home.how.s1")}</li>
            <li>{t("home.how.s2")}</li>
            <li>{t("home.how.s3")}</li>
            <li>{t("home.how.s4")}</li>
          </ol>
        </section>

        <section className="section" aria-labelledby="recent">
          <h2 id="recent">{t("home.recent.title")}</h2>
          {recent.state === "loading" && <Loading />}
          {recent.state === "error" && <p className="muted">{t("common.networkError")}</p>}
          {recent.state === "ok" && (recent.value.length ? <MessageList items={recent.value} /> : <p className="empty">{t("home.recent.empty")}</p>)}
          <p>
            <Link href="/explore">{t("home.recent.all")}</Link>
          </p>
        </section>

        <section className="section" aria-labelledby="distant">
          <h2 id="distant">{t("home.distant.title")}</h2>
          {distant.state === "loading" && <Loading />}
          {distant.state === "error" && <p className="muted">{t("common.networkError")}</p>}
          {distant.state === "ok" && (distant.value.length ? <MessageList items={distant.value} /> : <p className="empty">{t("home.distant.empty")}</p>)}
        </section>

        <section className="section" aria-labelledby="status">
          <h2 id="status">{t("home.status.title")}</h2>
          <p className="muted">{t("home.status.intro")}</p>
          {status.state === "loading" && <Loading />}
          {status.state === "error" && <p className="muted">{t("home.status.unavailable")}</p>}
          {status.state === "ok" && (
            <>
              <h3>{t("home.transparency.title")}</h3>
              <dl className="stats">
                {stat(t("stat.messages"), status.value.finalized_messages)}
                {stat(t("stat.blocks"), status.value.certified_blocks)}
                {stat(t("stat.languages"), status.value.languages)}
                {stat(t("stat.countries"), status.value.countries_disclosed)}
                {stat(t("stat.guardiansVerified"), status.value.guardians?.with_verified_receipts)}
                {stat(
                  t("stat.guardiansSelf"),
                  status.value.guardians ? (status.value.guardians.full_self_reported ?? 0) + (status.value.guardians.partial_self_reported ?? 0) : undefined,
                )}
                {stat(t("stat.witnesses"), status.value.witnesses)}
                {stat(t("stat.epoch"), status.value.governance_epoch)}
              </dl>
            </>
          )}
          <h3>{t("home.genesis.title")}</h3>
          <p>
            <strong>{status.state === "ok" && status.value.genesis_test?.status ? status.value.genesis_test.status : t("stat.genesisTestNot")}</strong>
          </p>
          <p className="muted">{t("home.genesis.body")}</p>
          <p>
            <Link href="/network">{t("home.status.more")}</Link>
          </p>
        </section>

        <div className="columns">
          <section className="section" aria-labelledby="guardian">
            <h2 id="guardian">{t("home.guardian.title")}</h2>
            <p>{t("home.guardian.body")}</p>
            <p>
              <Link href="/guardians">{t("home.guardian.link")}</Link>
            </p>
          </section>
          <section className="section" aria-labelledby="open">
            <h2 id="open">{t("home.open.title")}</h2>
            <p>{t("home.open.body")}</p>
          </section>
          <section className="section" aria-labelledby="verify">
            <h2 id="verify">{t("home.verify.title")}</h2>
            <p>{t("home.verify.body")}</p>
            <p>
              <Link href="/verify">{t("home.verify.link")}</Link>
            </p>
          </section>
        </div>

        <section className="section notice-quiet" aria-labelledby="permanent">
          <h2 id="permanent">{t("home.permanent.title")}</h2>
          <p>{t("home.permanent.body")}</p>
        </section>
      </div>
    </>
  );
}
