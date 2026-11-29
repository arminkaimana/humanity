# Offline Humanity Reader

`humanity-reader.html` is a single, self-contained HTML file (Specification Section 39). It reads and checks an exported Humanity archive with nothing but the files and a web browser: no server, no build step, no network access, no framework.

## Use

1. Open `humanity-reader.html` directly from disk (`file://`) in any current browser.
2. Choose the archive folder (or individual files), or drag and drop them onto the page.
3. Press **Verify loaded data**. Optionally paste a genesis hash you obtained from an independent source first.
4. Browse by year, language, recipient, category and collection; search the text; look up family messages with a family key; read the Era Context documents.

## What it reads

- `genesis/genesis.json`
- `governance/<epoch>/transition.json` and `governance/transitions.json`
- `blocks/<height:012>/<block_hash>/header.json`, `body.json`, `certificate.json`
- `messages/*.jsonl` shards: one JSON object per line, each a block entry, a redaction tombstone, or a complete `{header, body, certificate}` block
- single-file blocks `{header, body, certificate}` and message certificates (`type: "message_certificate"`)
- `collections/*.json` (signed collection manifests)
- `context/**.md` and `context/**.txt` (shown as plain preformatted text)

## What it verifies

| Check | How | Status |
| ----- | --- | ------ |
| Message identifiers | SHA-256 of `"HMP:MESSAGE:1" ‖ 0x00 ‖ JCS(payload)` (HMP integer profile) | Verified |
| Block hashes, body hashes, Merkle roots, chain links to the genesis hash | SHA-256, RFC 9162 | Verified |
| Publisher signature and Witness quorum, author signatures | Ed25519 through WebCrypto | Verified only where the browser supports Ed25519; otherwise reported as not verified |
| Moderation attestations, governance transition signatures, suppression notices, collection signatures, OpenTimestamps proofs | — | Not verified here; use `verifiers/python` and OpenTimestamps tools |

SHA-256 uses WebCrypto when available and a built-in JavaScript implementation otherwise. Lineage tags use PBKDF2-HMAC-SHA256 with 600,000 iterations (PROTOCOL.md Section 6); the BIP-39 English wordlist is embedded (from `verifiers/python/bip39-english.txt`, MIT license).

Browser JSON parsing does not reject duplicate keys or non-integer numbers the way protocol parsers must, and browser Ed25519 may differ from strict RFC 8032 rules in rare edge cases. For a normative verification use `verifiers/python/humanity_verify.py`.

## Safety

All archive content is treated as hostile data. It is placed in the page only with `textContent` (never as HTML), files over 256 MiB are skipped, malformed JSON lines are reported and skipped, and a restrictive Content Security Policy (script and style hashes, `default-src 'none'`, `connect-src 'none'`) prevents any network request.

## Development

- `pnpm --filter @humanity/reader check` asserts the file is under 500 KiB, contains no external URLs in `src`/`href`/`action` attributes or CSS, uses no HTML-injection or network primitives, and that its CSP hashes match the inline code.
- After editing the inline script or style, run `pnpm --filter @humanity/reader fix-csp` to update the hashes.
- `apps/reader/test/reader.test.ts` extracts the `<script id="hmp-core">` block and runs it in Node against `tests/protocol-vectors` (run `npx vitest run apps/reader` from the repository root).
