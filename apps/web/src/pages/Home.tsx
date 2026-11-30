import { useI18n } from "../i18n";
import { Link } from "../router";
import { network, recentMemories } from "../relay";
import { useLoad } from "../lib/useLoad";
import { ErrorNotice, Loading, MemoryCard, NetworkNotice } from "../components/common";

export default function Home() {
  const { t } = useI18n();
  const net = useLoad(() => network(), []);
  const recent = useLoad(() => recentMemories(3), []);
  return (
    <>
      <section className="hero">
        <div className="hero-inner">
          <h1>{t("home.title")}</h1>
          <p className="lead">{t("home.subtitle")}</p>
          <p>{t("home.lead")}</p>
          <p className="button-row">
            <Link className="button button-primary" href="/write">
              {t("home.ctaWrite")}
            </Link>
            <Link className="button button-secondary" href="/explore">
              {t("home.ctaExplore")}
            </Link>
          </p>
        </div>
      </section>
      <section className="page">
        {net.state === "ok" && <NetworkNotice network={net.value} />}
        <h2>{t("home.how")}</h2>
        <div className="grid-3">
          {(["how1", "how2", "how3"] as const).map((k) => (
            <div key={k} className="panel">
              <h3>{t(`home.${k}.title`)}</h3>
              <p>{t(`home.${k}.body`)}</p>
            </div>
          ))}
        </div>
        <h2>{t("home.recent")}</h2>
        {recent.state === "loading" && <Loading />}
        {recent.state === "error" && <ErrorNotice error={recent.error} onRetry={recent.reload} />}
        {recent.state === "ok" && (recent.value.length === 0 ? <p className="muted">{t("home.empty")}</p> : recent.value.map((m) => <MemoryCard key={m.id} m={m} />))}
        <p>
          <Link href="/explore">{t("home.allMemories")}</Link>
        </p>
      </section>
    </>
  );
}
