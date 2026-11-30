# Tasks

The live task board. Items are grouped by who can do them. Agents must not pick up items marked **human** without operator authorization.

## Human-dependent (see docs/human-tracks/STATUS.md)

- [ ] **human** H1 — Recruit four independent Witness operators in at least three jurisdictions; run the key ceremony. Tooling and guides are ready: `humanity join witness`, `docs/participants/`, invitation template (nothing sent).
- [ ] **human** H2 — Choose a legal form and jurisdiction; have counsel review every file in `docs/legal/` and `PRIVACY.md`.
- [ ] **human** H3 — Authorize at least two independent moderation operators; recruit and train reviewers for English, Russian and Spanish.
- [ ] **human** H4 — Agree terms with at least two archival institutions; perform and verify the first deposit.
- [ ] **human** H5 — Gather the Founding Collection with consent records.
- [ ] **human** H6 — Recruit an independent Genesis Test recovery team.
- [ ] **human** H7 — Open the preservation fund; publish the Read-only Preservation Mode cost.
- [ ] **human** H8 — Translators and Era Context editors; editorial review of `context/drafts/`.
- [ ] **human** Decide the production network identifier, domain and trademark search.
- [ ] **human** Publish the security contact in SECURITY.md and the conduct contact in CODE_OF_CONDUCT.md.

## Engineering — needs operator authorization (external or paid services)

- [ ] Live OpenTimestamps test: stamp a throwaway digest on public calendars, upgrade after confirmation, verify with `ots verify` and a Bitcoin node.
- [ ] Live IPFS test against a local Kubo node; confirm CIDs for objects under 1 MiB match `rawCidV1`.
- [ ] Arweave: implement an `ArweaveUploader` with the operator's wallet (kept outside the repository) and test on a small budget.
- [ ] Deploy the Worker to a staging account (requires Node.js 22+ for wrangler), with separate D1, R2 and secrets.
- [ ] Measure Claude classifier quality and cost on a labeled, consented test set before enabling auto-approval.

## Engineering — can proceed now

- ~~Partner-assisted submission with signed `partner_authorization` records and per-partner daily limits~~ — done (`/v1/partner/submissions`, `humanity partner authorize`).
- ~~Record partner provenance in the archive~~ — done: payload field `assisted_by`, required for `transcribed` messages, in both verifiers and the vectors.
- ~~Suppression retractions and key compromise notices~~ — done (new separators, vectors, both verifiers).
- ~~Witness and Guardian enrollment~~ — done: self-signed candidacies, announcements and receipts (`HMP:ENROLLMENT:1`), enrollment API, `humanity join`, admission tooling, `/join` page.
- [ ] Publish a signed Docker image of the node to a registry (needs operator authorization for the registry account).
- [ ] Optional active probing of announced mirrors (fetch their head) in addition to self-signed receipts.
- ~~API endpoints for retractions and key compromise notices~~ — done; reported compromises appear in `/v1/network/status`.
- [ ] Web interface warning on objects signed with a key after its reported compromise time.
- ~~Era Context Archive release tooling~~ — done (`humanity context release|sign|verify`).
- ~~Collection curation tooling~~ — done (`humanity collection create|verify`).
- ~~Institutional deposit registry tooling~~ — done (`humanity deposit record|verify`).
- ~~Guardian peer discovery from exported peer manifests and local copies~~ — done (`peer_manifest_files`, `local_sources`, `humanity peers export`).
- [ ] Guardian peer discovery through IPFS.
- ~~Performance benchmarks at 100,000 messages~~ — done, see docs/operations/BENCHMARKS.md.
- [ ] Benchmark on Cloudflare D1/R2 and switch search to SQLite FTS5 before archives approach one million messages.
- [ ] Optional separate `apps/admin` if reviewer workflows outgrow the web app route.
- [ ] Specification and PROTOCOL.md reconciliation items below.

## Specification and protocol reconciliation

Raised by the independent verifier and documentation reviews; resolved items are struck through.

- ~~Ed25519 verification equation must be exact~~ — PROTOCOL.md 1.3 now requires the cofactored equation; both verifiers comply.
- ~~Governance file layout differs between documents~~ — `governance/{epoch}/transition.json` everywhere.
- ~~No check that messages predate their block or that block times do not go backwards~~ — added to PROTOCOL.md 11 and both verifiers.
- ~~Specification 8.11 and 37.3 should point to PROTOCOL.md for the exact separator list and moderation signature input (PROTOCOL.md is authoritative).~~ — done in specification 1.1.1.
- ~~Define `policy_digest` precisely: SHA-256 of the exact bytes of `/governance/policies/{version}.txt`.~~ — done in specification 1.1.1.
- [ ] PROTOCOL.md should define field schemas for collection manifests, context releases, partner authorizations, snapshot manifests, epoch seals and availability receipts (the TypeScript and Python implementations already agree on them).
- ~~Production quorum rule: document `n ≥ 3f + 1`, quorum `≥ 2f + 1` as the production requirement (GOVERNANCE.md) while the protocol keeps "strict majority" as its minimum.~~ — done in specification 1.1.1.
- ~~Specification 5.4 should say "code points" instead of "Unicode characters".~~ — done in specification 1.1.1.

## Web app follow-ups (from the web app review)

- [ ] Use the new `consent_version` and `moderation_policy_version` fields of `/v1/network/status` in the web app instead of build settings.
- [ ] Use the cursor parameters of `client.lineage` and `client.authorMessages` for more than 100 results.
- [ ] Typed status and moderation-queue responses exported from the SDK.
- [ ] Publish moderation reason codes in a machine-readable file and generate the UI list from it.
- [ ] Show the collections a message belongs to.
- [ ] Accessible alternative path when the bot check cannot run (Specification 42.2).
- [ ] Test the offline reader opened directly from `file://` in major browsers.

## Known limitations

- The MVP is a witnessed single-publisher ledger, not Byzantine fault-tolerant consensus (ADR 0003).
- Lineage tags make messages written with the same family key publicly linkable to each other.
- One compromised curator or context editor key can sign a collection or context release; these records carry no authority over history.
- Rate limiting relies on daily-rotating HMAC identifiers of client addresses and can be evaded by changing addresses; Turnstile and human review are the main defenses.
- The pure-Python verifier is slow for very large archives (about 2.6 ms per signature).
- Moderation runs in the interim automated legal-only mode (Specification Section 48): no human reviews submissions, there are no appeals, and Llama Guard 3 officially supports only English, French, German, Hindi, Italian, Portuguese, Spanish and Thai. Its accuracy in other languages, including Russian, has not been measured.
- The Workers AI free allocation (10,000 Neurons per day) covers roughly 400 checks per day; beyond it, checks fail and submissions are refused until the next day unless the account is on Workers Paid.
- Sealed family messages hide text, not existence: date, language, recipient, category, origin and public label stay public. AES-256-GCM and HKDF-SHA256 are not promised to stay secure for centuries.
- Enrollment signatures prove key possession only. Independence of Witness candidates is judged by people, from public declarations and fingerprint publications; nothing technical proves it.
- Availability receipts are claims compared with the node's history; they do not prove that the Guardian still stores the data. Spot checks of announced mirrors are manual for now.
- The Python verifier checks sealed message structure and seal-key derivation but cannot decrypt (AES-GCM is not in the Python standard library); decryption is covered by the TypeScript implementation and the offline reader.
