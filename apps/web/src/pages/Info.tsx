import { useI18n } from "../i18n";
import { config } from "../relay";

export default function Info({ page }: { page: "about" | "privacy" }) {
  const { t } = useI18n();
  if (page === "privacy") {
    return (
      <section className="page narrow">
        <h1>{t("privacy.title")}</h1>
        <p>{t("privacy.p1")}</p>
        <p>{t("privacy.p2")}</p>
        <p>{t("privacy.p3")}</p>
        <p>{t("privacy.p4")}</p>
        <p>{t("privacy.p5")}</p>
      </section>
    );
  }
  return (
    <section className="page narrow">
      <h1>{t("about.title")}</h1>
      <p className="lead">{t("about.p1")}</p>
      <p>{t("about.p2")}</p>
      <p>{t("about.p3")}</p>
      <h2>{t("about.principles")}</h2>
      <ul>
        {(["about.pr1", "about.pr2", "about.pr3", "about.pr4", "about.pr5"] as const).map((k) => (
          <li key={k}>{t(k)}</li>
        ))}
      </ul>
      <p>
        {config.repositoryUrl ? (
          <a href={`${config.repositoryUrl}/blob/main/docs/specification/HMP-2.md`} rel="noopener noreferrer">
            {t("about.spec")}
          </a>
        ) : (
          t("about.spec")
        )}
      </p>
    </section>
  );
}
