import { useEffect, useRef, useState } from "react";
import type { FamilyKey, KeyPair, ReceiptStatus } from "@humanity/sdk";
import type { NetworkInfo } from "../api";
import { useI18n } from "../i18n";
import { Link } from "../router";
import { receiptFragment, receiptUrl } from "../lib/receiptLink";
import { groupHex } from "../lib/text";
import { printArea } from "../lib/print";
import { CopyButton, codeLabel, formatDate } from "../components/common";
import { AuthorKeySheet, FamilyKeySheet } from "../components/KeySheets";

export interface SubmissionResult {
  receiptId: string;
  receiptSecret: string;
  status: ReceiptStatus;
  messageId: string;
  network: NetworkInfo;
  windowHours: number | null;
  familyKey: FamilyKey | null;
  familyMessageIds: string[];
  sealed: boolean;
  authorKey: KeyPair | null;
  authorMessageIds: string[];
}

export const RECEIPT_SESSION_KEY = "humanity.receipt";

/** The calm closing moment after submission (Specification Section 5.5), with the private receipt and key sheets. */
export default function Submitted({ result, onAnother }: { result: SubmissionResult; onAnother: () => void }) {
  const { t, locale } = useI18n();
  const heading = useRef<HTMLHeadingElement>(null);
  const [remember, setRemember] = useState(false);
  const link = receiptUrl(location.origin, result.receiptId, result.receiptSecret);
  const s = result.status;

  useEffect(() => heading.current?.focus(), []);
  useEffect(() => {
    try {
      if (remember) sessionStorage.setItem(RECEIPT_SESSION_KEY, receiptFragment(result.receiptId, result.receiptSecret));
      else sessionStorage.removeItem(RECEIPT_SESSION_KEY);
    } catch {
      /* storage unavailable */
    }
  }, [remember, result.receiptId, result.receiptSecret]);

  const hours = result.windowHours;
  const ctx = { networkId: result.network.networkId, genesisHash: result.network.genesisHash };

  return (
    <section className="page narrow done">
      <div className="closing screen-only">
        <h1 ref={heading} tabIndex={-1}>
          {t("done.title")}
        </h1>
        <p className="lead">{t("done.body")}</p>
        <h2>{t("done.next.title")}</h2>
        <ol className="steps">
          <li>{t("done.next.1")}</li>
          <li>{hours !== null ? t("done.next.2", { hours }) : t("done.windowLaterUnknown")}</li>
          <li>{t("done.next.3")}</li>
        </ol>
      </div>

      <section className="receipt print-area" data-area="receipt" aria-labelledby="receipt-title">
        <h2 id="receipt-title">{t("done.receipt.title")}</h2>
        <p className="notice notice-warning">{t("done.receipt.warning")}</p>
        <dl>
          <div className="field-row">
            <dt>{t("done.receipt.id")}</dt>
            <dd className="mono break">
              {result.receiptId} <CopyButton value={result.receiptId} />
            </dd>
          </div>
          <div className="field-row">
            <dt>{t("done.receipt.secret")}</dt>
            <dd className="mono break">
              {result.receiptSecret} <CopyButton value={result.receiptSecret} />
            </dd>
          </div>
          <div className="field-row">
            <dt>{t("done.receipt.link")}</dt>
            <dd className="mono break">
              {link} <CopyButton value={link} />
            </dd>
          </div>
          <div className="field-row">
            <dt>{t("done.receipt.messageId")}</dt>
            <dd className="mono break">{groupHex(result.messageId, 8)}</dd>
          </div>
          <div className="field-row">
            <dt>{t("done.receipt.status")}</dt>
            <dd>{codeLabel(t, "state", s.state)}</dd>
          </div>
        </dl>
        <p>
          {s.withdrawal_ends_at
            ? t("done.windowUntil", { date: formatDate(s.withdrawal_ends_at, locale, true) })
            : hours !== null
              ? t("done.windowLater", { hours })
              : t("done.windowLaterUnknown")}
        </p>
        <p className="muted">{t("done.notProof")}</p>
        <div className="button-row no-print">
          <button type="button" className="button button-secondary" onClick={() => printArea("receipt")}>
            {t("done.receipt.print")}
          </button>
          <Link className="button button-secondary" href={`/receipt${receiptFragment(result.receiptId, result.receiptSecret)}`}>
            {t("done.receipt.open")}
          </Link>
        </div>
        <label className="choice no-print">
          <input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} />
          {t("done.remember")}
        </label>
      </section>

      {result.sealed && <p className="notice warning-text">{t("submitted.sealed")}</p>}
      {result.familyKey && <FamilyKeySheet familyKey={result.familyKey} ctx={{ ...ctx, messageIds: result.familyMessageIds }} />}
      {result.authorKey && <AuthorKeySheet authorKey={result.authorKey} ctx={{ ...ctx, messageIds: result.authorMessageIds }} />}

      <p className="screen-only">
        <button type="button" className="button button-secondary" onClick={onAnother}>
          {t("done.another")}
        </button>
      </p>
    </section>
  );
}
