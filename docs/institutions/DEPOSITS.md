# Institutional Deposits — Operational Plan

**Status:** Draft, Milestone 0. Operational form of specification Section 40. Track H4. **No account has been created, no institution has been contacted, and nothing has been deposited.** Creating accounts, contacting institutions and uploading anything require explicit operator authorization (AGENTS.md).

## 1. Principle

The project's own network is one layer of preservation. Independent cultural and archival institutions are another. Both are required (specification principle 30). An institution holding a copy should not depend on the project's software, keys or continued existence to keep it.

## 2. Candidate institutions

For every candidate: **verify current terms before use** — acceptable-content policies, size limits, costs, retention commitments, account requirements, and whether the service accepts content of this kind. The descriptions below are general and must not be read as statements of any institution's commitment.

| Candidate | Intended use | Status | Notes and things to verify |
| --------- | ------------ | ------ | -------------------------- |
| **Internet Archive** | Archive snapshots | Not evaluated | Verify current terms before use. Upload requirements, item size limits, collection policies, whether public message archives are acceptable, and how long items are retained. |
| **Software Heritage** | Source code of all releases | Not evaluated | Verify current terms before use. It archives public source code repositories; confirm how to request archival of the repository and of each release, and how to obtain persistent identifiers. |
| **Zenodo** (or comparable research repositories) | Citable, DOI-identified snapshots within size limits | Not evaluated | Verify current terms before use. Per-record size limits, whether the content type and license are acceptable, versioning of records, DOI assignment. |
| **National and legal-deposit libraries** | Long-term holding by a public institution | Not evaluated | Verify current terms before use. Whether any library accepts deposit of digital archives of this kind, in which formats, and under what agreement. Depends on the legal entity's jurisdiction. |
| **LOCKSS-style distributed preservation networks** | Multiple institutional copies with integrity auditing | Not evaluated | Verify current terms before use. Membership requirements, content scope, technical ingest method. |
| **Film-based or other long-term offline archive services** | Offline physical copy | Not evaluated | Verify current terms before use. Cost, minimum volume, readability guarantees offered, retrieval process. Subject to budget. |

## 3. What is deposited

Only **finalized, moderated** content, **redacted according to the honored notice set** (specification Section 40.4). Never operational data, receipt secrets, moderation notes, reports or private keys.

### 3.1 Quarterly snapshot

- Genesis manifest.
- All governance transitions and adopted moderation policies.
- All finalized block headers, bodies (or tombstones) and certificates.
- Anchor commitments and `.ots` proofs.
- Suppression notices, collection manifests, context releases.
- Snapshot manifest (`/snapshots/{snapshot_hash}/manifest.json`) listing every file with its SHA-256.
- `START_HERE.txt` and plain-text chronological files (`messages/<year>.txt`).
- Offline Humanity Reader (single HTML file).

### 3.2 Annual complete package

Everything in 3.1 plus (specification Section 11.5):

- Protocol specification and `PROTOCOL.md`.
- Reference software source code, dependency lockfiles and legally redistributable dependency sources.
- Portable verifiers (TypeScript and Python).
- Software licenses.
- Era Context Archive, all releases.
- Build instructions and container definitions.
- Cryptographic checksums of every file.

### 3.3 Preparation

```
humanity deposit prepare --type snapshot|complete --notice-set <honored-notices.json> --out deposit/
```

(Planned command.) The command produces the package, the snapshot manifest and its hash, and a checksum list.

## 4. Schedule

| Frequency | Deposit | Minimum targets |
| --------- | ------- | --------------- |
| Quarterly | Snapshot | At least **two** independent institutions |
| Annually | Complete archival package | At least one institution that accepts large packages, plus source code to Software Heritage or equivalent |
| Each release | Source code of the release | Software Heritage or equivalent |

Milestone 4 requires at least one completed, verified deposit (specification Section 31).

## 5. Procedure per deposit

1. **Authorize.** The operator authorizes this specific deposit (institution, package, size, cost).
2. **Prepare** the package (Section 3.3).
3. **Anchor** the snapshot manifest hash through OpenTimestamps before or at upload.
4. **Upload** using the institution's own documented method.
5. **Retrieve** the deposited package from the institution, as an outside user would, into a fresh directory.
6. **Verify** the retrieved copy:

   ```
   humanity deposit verify deposit-retrieved/ --genesis-hash <pinned hash> --expect-snapshot <snapshot_hash>
   humanity verify-archive deposit-retrieved/archive --genesis-hash <pinned hash>
   ```

7. **Record** the deposit in the public registry (Section 6) and in `storage_locations`.
8. **Report** the latest verified deposit per institution on the network health dashboard.
9. **Re-verify** each deposit at least annually; record the result even if retrieval fails.

## 6. Deposit registry format

The registry is public, append-only and stored in the archive. Proposed file: `/deposits/registry.jsonl`, one JSON object per line. (This path is not yet part of PROTOCOL.md Section 12; registry entries are operational metadata and are not hashed protocol objects.)

```json
{
  "deposit_id": "32-hex random identifier",
  "network_id": "humanity-mainnet",
  "institution": "Name of institution",
  "type": "snapshot | complete | source",
  "snapshot_hash": "sha256-hex or null",
  "package_sha256": "sha256-hex of the uploaded package",
  "size_bytes": 0,
  "redaction": "complete | redacted",
  "notice_set_sha256": "sha256-hex of the honored notice set, or null",
  "deposited_at": "YYYY-MM-DDTHH:MM:SSZ",
  "identifiers": { "url": null, "doi": null, "accession": null, "swhid": null },
  "anchor": { "commitment_date": "YYYY-MM-DD or null", "status": "pending | bitcoin_included | confirmed | not_submitted" },
  "verifications": [
    { "verified_at": "YYYY-MM-DDTHH:MM:SSZ", "result": "pass | fail | unreachable", "verifier": "tool and version", "notes": "" }
  ]
}
```

New verifications are appended as new lines with the same `deposit_id` rather than editing earlier lines.

The dashboard reads the registry and shows, per institution: latest deposit, its type, complete or redacted, and date of last successful verification.

## 7. Risks

- Institutions may change terms, remove items or close. Mitigation: several institutions, annual re-verification.
- A retrieved deposit may be tampered with. Mitigation: verification against the independently pinned genesis hash and the anchored snapshot hash.
- Upload costs. Mitigation: budget limits and operator authorization per deposit.
