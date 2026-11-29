# Benchmarks

Measured, not estimated (Specification Section 25.5). Reproduce with:

```bash
pnpm --filter @humanity/load-testing bench -- 100000 1000
```

## 2026-11-29 — 100,000 synthetic messages

Hardware: Apple M4 Pro, 12 cores, 24 GiB RAM, local SSD. Node.js 20.19.2, macOS. Single process, no network. Synthetic messages of about 110 characters, 1,000 per block (100 blocks), each with a moderation attestation; 4 Witness signatures per block.

| Measurement | Result | Target (Section 25.5) |
| ----------- | ------ | --------------------- |
| Build and write the archive | 39.4 s | — |
| Streaming verification of the full archive (TypeScript) | 86.4 s (≈1,160 messages/s) | streaming, not loading the archive into memory |
| Peak memory during verification | 136 MiB RSS | — |
| Index rebuild from the archive (includes full re-verification) | 88.8 s | rebuildable |
| Streaming verification with the independent Python verifier (standard library only) | 300 s, 0 issues | independent verification |
| Search, 100 queries, 20 results each | p50 0.2 ms, p95 24.1 ms | p95 < 500 ms |
| Message lookup (index + archive read) | p95 4.4 ms | p95 < 500 ms |

Notes:

- Verification time is dominated by Ed25519 signature checks (one moderation attestation per message plus block signatures).
- Search uses SQLite `LIKE` over normalized text; the p95 is the worst case of a query that matches nothing and scans every row. A full-text index (SQLite FTS5) is the next step if archives grow beyond about a million messages.
- These are single-machine measurements. Cloudflare D1 and R2 latencies were not measured.
