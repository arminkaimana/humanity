import type { CertificateCheck } from "@humanity/sdk";
import { useI18n } from "../i18n";
import { codeLabel } from "./common";

/** Shows each verification check separately, with its technical detail. */
export function CheckList({ checks }: { checks: CertificateCheck[] }) {
  const { t } = useI18n();
  return (
    <ul className="checks">
      {checks.map((c, i) => (
        <li key={`${c.name}-${i}`} className={c.ok ? "check-ok" : "check-fail"}>
          <span className="check-mark" aria-hidden="true">
            {c.ok ? "✓" : "✗"}
          </span>
          <span>
            <strong>{codeLabel(t, "check", c.name)}</strong> — {c.ok ? t("check.passed") : t("check.failed")}
            <span className="check-detail" lang="en">
              {c.detail}
            </span>
          </span>
        </li>
      ))}
    </ul>
  );
}
