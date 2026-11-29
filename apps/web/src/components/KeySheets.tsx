import type { FamilyKey, KeyPair } from "@humanity/sdk";
import { useI18n } from "../i18n";
import { groupHex } from "../lib/text";
import { printArea } from "../lib/print";
import { Qr } from "./Qr";

interface SheetContext {
  networkId: string;
  genesisHash: string;
  messageIds: string[];
}

function Instructions({ keyName }: { keyName: "sheet.family.instructions" | "sheet.author.instructions" }) {
  const { t, tEn, locale } = useI18n();
  return (
    <div className="sheet-instructions">
      <p>{t(keyName)}</p>
      {locale !== "en" && (
        <div lang="en" dir="ltr">
          <h4>{tEn("sheet.english")}</h4>
          <p>{tEn(keyName)}</p>
        </div>
      )}
    </div>
  );
}

function Common({ ctx }: { ctx: SheetContext }) {
  const { t } = useI18n();
  return (
    <dl className="sheet-fields">
      <div className="field-row">
        <dt>{t("sheet.network")}</dt>
        <dd className="mono">{ctx.networkId}</dd>
      </div>
      <div className="field-row">
        <dt>{t("sheet.genesis")}</dt>
        <dd className="mono break">{groupHex(ctx.genesisHash, 8)}</dd>
      </div>
      <div className="field-row">
        <dt>{t("sheet.messages")}</dt>
        <dd>
          <ul className="plain mono break">
            {ctx.messageIds.map((id) => (
              <li key={id}>{groupHex(id, 8)}</li>
            ))}
          </ul>
        </dd>
      </div>
    </dl>
  );
}

/** Printable Family Key Sheet (Specification Section 34.6). Generated locally; never uploaded. */
export function FamilyKeySheet({ familyKey, ctx }: { familyKey: FamilyKey; ctx: SheetContext }) {
  const { t, tEn, locale } = useI18n();
  return (
    <section className="key-sheet print-area" data-area="family" aria-labelledby="family-sheet-title">
      <h2 id="family-sheet-title">
        {t("sheet.family.title")}
        {locale !== "en" && <span className="sheet-en" lang="en"> · {tEn("sheet.family.title")}</span>}
      </h2>
      <div className="sheet-body">
        <div>
          <h3>{t("sheet.family.words")}</h3>
          <ol className="key-words" lang="en">
            {familyKey.words.split(" ").map((w, i) => (
              <li key={i}>{w}</li>
            ))}
          </ol>
          <h3>{t("sheet.family.hex")}</h3>
          <p className="mono key-hex">{familyKey.hex}</p>
        </div>
        <Qr text={familyKey.words} label={t("sheet.family.qr")} />
      </div>
      <Common ctx={ctx} />
      <Instructions keyName="sheet.family.instructions" />
      <p className="muted small">{t("sheet.local")}</p>
      <button type="button" className="button button-secondary no-print" onClick={() => printArea("family")}>
        {t("sheet.family.print")}
      </button>
    </section>
  );
}

/** Printable Author Key Sheet (Specification Section 35.4). */
export function AuthorKeySheet({ authorKey, ctx }: { authorKey: KeyPair; ctx: SheetContext }) {
  const { t, tEn, locale } = useI18n();
  return (
    <section className="key-sheet print-area" data-area="author" aria-labelledby="author-sheet-title">
      <h2 id="author-sheet-title">
        {t("sheet.author.title")}
        {locale !== "en" && <span className="sheet-en" lang="en"> · {tEn("sheet.author.title")}</span>}
      </h2>
      <p className="notice notice-warning">
        {t("sheet.author.warning")}
        {locale !== "en" && (
          <span lang="en">
            <br />
            {tEn("sheet.author.warning")}
          </span>
        )}
      </p>
      <div className="sheet-body">
        <dl className="sheet-fields">
          <div className="field-row">
            <dt>{t("sheet.author.secret")}</dt>
            <dd className="mono break key-hex">{authorKey.secretKey}</dd>
          </div>
          <div className="field-row">
            <dt>{t("sheet.author.public")}</dt>
            <dd className="mono break">{authorKey.publicKey}</dd>
          </div>
          <div className="field-row">
            <dt>{t("sheet.author.fingerprint")}</dt>
            <dd className="mono break">{groupHex(authorKey.keyId, 8)}</dd>
          </div>
        </dl>
        <Qr text={authorKey.secretKey} label={t("sheet.author.qr")} />
      </div>
      <Common ctx={ctx} />
      <Instructions keyName="sheet.author.instructions" />
      <p className="muted small">{t("sheet.local")}</p>
      <button type="button" className="button button-secondary no-print" onClick={() => printArea("author")}>
        {t("sheet.author.print")}
      </button>
    </section>
  );
}
