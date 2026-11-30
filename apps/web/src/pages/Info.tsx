import { useI18n, type MessageKey } from "../i18n";
import { config } from "../api";

const PAGES: Record<"about" | "privacy", MessageKey[]> = {
  about: ["about.title", "about.p1", "about.p2", "about.p3", "about.status"],
  privacy: ["privacy.title", "privacy.p1", "privacy.p2", "privacy.p3", "privacy.p4"],
};

const DOCS: Record<"about" | "privacy", string[]> = {
  about: ["PROTOCOL.md", "docs/specification/SPECIFICATION.md", "GOVERNANCE.md", "docs/human-tracks/STATUS.md"],
  privacy: ["PRIVACY.md", "docs/legal/PUBLICATION_TERMS.md"],
};

/** Short, honest informational pages that point to the repository documents. */
export default function Info({ page }: { page: "about" | "privacy" }) {
  const { t } = useI18n();
  const [title, ...paras] = PAGES[page];
  const repo = config.repositoryUrl?.replace(/\/+$/, "");
  return (
    <section className="page narrow">
      <h1>{t(title!)}</h1>
      {paras.map((k, i) => (
        <p key={k} className={i === paras.length - 1 ? "notice notice-quiet" : undefined}>
          {t(k)}
        </p>
      ))}
      <ul className="doc-links">
        {DOCS[page].map((d) => (
          <li key={d}>{repo ? <a href={`${repo}/blob/main/${d}`} rel="noopener noreferrer">{d}</a> : <code>{d}</code>}</li>
        ))}
      </ul>
    </section>
  );
}
