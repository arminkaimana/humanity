import { useEffect, useState } from "react";
import { useI18n } from "../i18n";
import { listMemories, network, type VerifiedMemory } from "../relay";
import { languageName } from "../lib/countries";
import { ErrorNotice, Loading, MemoryCard, NetworkNotice, codeLabel } from "../components/common";

export default function Explore() {
  const { t, locale } = useI18n();
  const [net, setNet] = useState<string | null>(null);
  const [items, setItems] = useState<VerifiedMemory[]>([]);
  const [rejected, setRejected] = useState(0);
  const [cursor, setCursor] = useState<string | undefined>(undefined);
  const [more, setMore] = useState(true);
  const [state, setState] = useState<"loading" | "idle" | "error">("loading");
  const [error, setError] = useState<unknown>(null);
  const [language, setLanguage] = useState("");
  const [category, setCategory] = useState("");

  const load = async (after?: string) => {
    setState("loading");
    try {
      setNet(await network());
      const page = await listMemories(after);
      setItems((prev) => {
        const seen = new Set(prev.map((m) => m.id));
        return [...prev, ...page.memories.filter((m) => !seen.has(m.id))];
      });
      if (!after) setRejected(page.rejected);
      else setRejected((n) => n + page.rejected);
      setCursor(page.next);
      setMore(page.more);
      setState("idle");
    } catch (e) {
      setError(e);
      setState("error");
    }
  };
  useEffect(() => {
    void load();
  }, []);

  const languages = [...new Set(items.map((m) => m.event.body.language))].sort();
  const categories = [...new Set(items.map((m) => m.event.body.category))].sort();
  const shown = items.filter((m) => (!language || m.event.body.language === language) && (!category || m.event.body.category === category));

  return (
    <section className="page">
      <h1>{t("explore.title")}</h1>
      {net && <NetworkNotice network={net} />}
      <p className="lead">{t("explore.lead")}</p>
      <div className="filters">
        <label>
          {t("explore.language")}{" "}
          <select value={language} onChange={(e) => setLanguage(e.target.value)}>
            <option value="">{t("explore.all")}</option>
            {languages.map((l) => (
              <option key={l} value={l}>
                {languageName(l, locale)}
              </option>
            ))}
          </select>
        </label>
        <label>
          {t("explore.category")}{" "}
          <select value={category} onChange={(e) => setCategory(e.target.value)}>
            <option value="">{t("explore.all")}</option>
            {categories.map((c) => (
              <option key={c} value={c}>
                {codeLabel(t, "category", c)}
              </option>
            ))}
          </select>
        </label>
      </div>
      {rejected > 0 && <p className="notice notice-warning">{t("explore.rejected", { n: rejected })}</p>}
      {shown.map((m) => (
        <MemoryCard key={m.id} m={m} />
      ))}
      {state === "idle" && shown.length === 0 && <p className="muted">{t("explore.empty")}</p>}
      {state === "loading" && <Loading />}
      {state === "error" && <ErrorNotice error={error} onRetry={() => load(cursor)} />}
      {state === "idle" && more && (
        <p>
          <button type="button" className="button button-secondary" onClick={() => load(cursor)}>
            {t("common.loadMore")}
          </button>
        </p>
      )}
    </section>
  );
}
