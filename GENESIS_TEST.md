# Genesis Test Runbook

**Status:** Draft. Operational form of specification Section 22.

> **Implementation note (2026-11-29).** The CLI exists. `humanity genesis-test run --dir DIR` performs the complete local simulation (stages A–H) and writes `report/genesis-test-report.md`; it passed all eleven acceptance criteria on the development machine. For a real, independent test, run the individual steps below with the existing commands: `humanity sync` or `humanity import` (stages A–C), `humanity verify-archive` (stage D), `humanity rebuild-index` and `humanity serve` (stage E), `humanity governance propose-transition | sign-transition | accept-transition | assemble | verify-transition | import` (stage F), and `humanity genesis-test report` (stage H). The step-specific `genesis-test prepare|recover` options shown below are still indicative; today `prepare` and `recover` run the full local simulation.

The Genesis Test is the project's mandatory proof of architectural independence and a **release acceptance requirement**. It shows that the original infrastructure and founding operator can disappear without destroying the archive or permanently preventing authorized new publication.

> **A locally simulated run does not count as independent validation.** A run performed by the founding team, on the founding team's machines, or with founder involvement, is a rehearsal. It is useful for finding bugs and must be labeled "rehearsal — not independent" in its report. Only a run by an independent recovery team (track H6) on a production-equivalent network satisfies the release requirement.

---

## 1. Roles

| Role | Who | Notes |
| ---- | --- | ----- |
| **Test coordinator** | Someone independent of the founding operator, agreed by the Witnesses | Owns the schedule and the report. |
| **Recovery team** | Independent people with no access to founding credentials (track H6) | Must not include the founder or the founding operator's staff. |
| **Disappearance custodian** | A person who disables founding resources and holds evidence that they stayed disabled | May be from the founding side; takes no part in recovery. |
| **Witnesses** | The Witness operators of the test network | Sign the succession transition and new blocks. |
| **Moderation operator (new)** | An operator not used before on the test network | Required to show moderation succession. |
| **Observers** | Optional, for example institutional partners | Read-only. |

---

## 2. Preparation

Performed before the test by the coordinator and the founding operator. Nothing here may be done for the recovery team during the test.

### 2.1 Test network

- [ ] A dedicated **production-equivalent** network with its own `network_id` (for example `humanity-genesis-test-<n>`), its own genesis manifest and its own keys. Never the production network (specification Section 22.2).
- [ ] Content is synthetic or explicitly authorized test messages only. Synthetic messages are clearly marked as test data in their text and are never presented as real human contributions.
- [ ] At least 4 Witnesses operated independently, quorum 3.
- [ ] At least one moderation operator in use (the "original" operator), plus a second operator key held by a different team that has not been used.
- [ ] Some blocks contain redaction tombstones and a valid suppression notice exists, to exercise redacted verification.
- [ ] Some messages carry lineage tags and author signatures.
- [ ] At least one collection manifest and one context release are published.
- [ ] Anchoring through OpenTimestamps has run for at least several days, and at least one proof is upgraded to a Bitcoin attestation.
- [ ] Guardians (at least two, operated by people other than the founding operator) hold full copies. At least one Offline Guardian holds an exported package.
- [ ] Copies on IPFS and Arweave (Arweave may use a test gateway or a small funded upload, only with operator authorization).
- [ ] At least one institutional-style deposit (a real one if available, otherwise a simulated deposit clearly labeled as such).

### 2.2 Baseline record

Run:

```
humanity genesis-test prepare --network <network_id> --out baseline/
```

The `prepare` command records, without secrets:

- Genesis hash.
- Number of finalized blocks, finalized messages, tombstones; archive size in bytes.
- Hash of the latest finalized block and its height.
- Current epoch and transition chain hash.
- Anchor commitments and their status.
- List of known archive sources (Guardian URLs, IPFS CIDs, Arweave identifiers, deposit identifiers).

The coordinator signs or checksums the baseline and gives a copy to an observer **before** the disappearance. The recovery team does **not** receive the baseline until Stage H; they must derive their own figures.

### 2.3 Independent references for the trust root

- [ ] The genesis hash of the test network is published through at least two channels the recovery team can reach without the founding infrastructure (for example printed in the test invitation, deposited with an institution, posted by a Witness operator).

### 2.4 Briefing for the recovery team

The recovery team receives only:

- This runbook.
- The `network_id`.
- A list of where public resources *might* be found (for example "a Guardian operated by X", "a deposit at institution Y"), the same kind of information an outsider could find.
- Contact details for Witness operators.

---

## 3. Simulated disappearance checklist

At the start time T0 the disappearance custodian makes the following unavailable to the recovery team and records evidence (screenshots, logs, revoked access lists) for the report:

- [ ] Original website.
- [ ] Original domain (DNS records removed or pointed elsewhere).
- [ ] Original Cloudflare account (no access for the recovery team; resources disabled).
- [ ] Original Workers.
- [ ] Original D1 database.
- [ ] Original R2 buckets.
- [ ] Original Durable Objects.
- [ ] Original GitHub organization (the recovery team must not use it; use archived source from Software Heritage, a deposit or a Guardian package).
- [ ] Original CI/CD pipeline.
- [ ] Original publisher private key (sealed away; custodian attests it was not used).
- [ ] Original founder credentials.
- [ ] Original publisher servers.
- [ ] Original moderation operator keys and the original moderation team.

The original operator must not participate in recovery, answer the recovery team's technical questions, or hand over files during the test.

### 3.1 Storage-outage scenario

The test must include a scenario in which **external storage providers are unavailable** and recovery relies on Guardian exports (specification Section 22.4). Run it either as a separate pass or by declaring IPFS and Arweave off-limits for the whole test. Record which variant was used.

---

## 4. Permitted resources

The recovery team may use only:

- Independent Guardian archives.
- Independent Witness records (signing decisions, stored block bodies).
- The public genesis manifest.
- Archived protocol documentation.
- Archived source code.
- Archived software dependencies.
- IPFS (except in the storage-outage scenario).
- Arweave (except in the storage-outage scenario).
- Bitcoin timestamp evidence.
- Existing independent governance keys (held by Witnesses, not the founder).
- Commodity computing infrastructure under the recovery team's control (for example a rented server or a laptop) and a newly registered domain.

Anything else used must be listed in the report as a deviation.

---

## 5. Recovery stages

Record the start and end time of each stage.

### Stage A — Archive discovery

1. Locate archive packages using independently held peer manifests, Guardian contacts or offline copies.
2. Record every source found and every source tried that failed.
3. Download into fresh, empty directories, one per source.

```
humanity genesis-test recover --network <network_id> --source <path-or-url> [--source ...] --work recovery/
```

### Stage B — Trust root recovery

1. Obtain the genesis manifest from the recovered package.
2. Compute its hash and compare it with at least two independently retained references (Section 2.3).
3. Do not proceed if the references disagree; record the discrepancy.

```
humanity verify --genesis recovery/genesis/genesis.json --expect-genesis-hash <hash-from-independent-source>
```

### Stage C — Historical reconstruction

1. Merge sources into one complete archive. Where sources differ, keep only objects that verify; never replace verified content with unverified data.
2. Fill gaps (missing blocks, missing bodies) from other sources.
3. Rebuild the archive layout described in PROTOCOL.md Section 12.

### Stage D — Integrity verification

Run the full verifier with the pinned genesis hash:

```
humanity verify-archive recovery/archive --genesis-hash <hash> --report recovery/verify-ts.json
```

Then run the independent Python reference verifier from `verifiers/python` on the same archive and compare results. Both must agree.

Verify:

- [ ] Every finalized message identifier.
- [ ] Every entry digest and block body hash (including blocks with redaction tombstones).
- [ ] Every Merkle root.
- [ ] Every previous-block reference and sequence continuity.
- [ ] Every publisher signature.
- [ ] Every required Witness certificate.
- [ ] Every governance transition (`humanity governance verify-transition`).
- [ ] Every moderation attestation against the epoch of its block.
- [ ] Suppression notices, collection manifests and context releases (`humanity suppression verify`, `humanity collection verify`, `humanity context verify`).
- [ ] Available external timestamp proofs (`humanity verify-timestamp`).

### Stage E — Application reconstruction

On a newly controlled environment and domain, **without Cloudflare**, using the Docker reference deployment:

1. Rebuild search indexes (`humanity rebuild-index`).
2. Deploy the public message explorer and static frontend.
3. Deploy the public read API.
4. Publish verification tools and the offline Humanity Reader (`humanity reader build`).
5. Confirm a sample of message certificates downloaded from the new explorer verify offline.

### Stage F — Publisher succession

1. The recovery team designates a new publisher operator and generates a new publisher key in a key ceremony ([docs/human-tracks/KEY_CEREMONY.md](docs/human-tracks/KEY_CEREMONY.md)).
2. The new moderation operator key is added in the same transition and the original moderation operator key is retired.
3. Draft the transition:

   ```
   humanity governance propose-transition --network <network_id> \
     --from-epoch <e> --last-finalized <block_hash>:<height> \
     --new-config new-epoch.json --reason "Genesis Test <n>: publisher and moderation succession" \
     --out transition.json
   ```

4. Each Witness persists its epoch seal, checks that `last_finalized_block_hash` equals what it sealed, and signs:

   ```
   humanity governance sign-transition transition.json --role witness --key <witness-key-file>
   ```

5. The new publisher signs acceptance (and any new Witness, if one was added):

   ```
   humanity governance sign-transition transition.json --role acceptance --key <new-publisher-key-file>
   ```

6. Verify and publish:

   ```
   humanity governance verify-transition transition-certificate.json --genesis-hash <hash>
   ```

The original publisher private key must not be required at any point.

### Stage G — Continued operation

1. Submit a new test message through the rebuilt application.
2. Moderate it with the new moderation operator under an adopted policy.
3. Let the withdrawal window elapse (a short window within the configured range may be used on the test network; record the value).
4. Create a new block in epoch `e + 1` referencing the recovered history.
5. Obtain the Witness quorum certificate.
6. Replicate the block to at least three independent archive operators.
7. Verify that the new block extends the recovered history under valid governance rules:

   ```
   humanity verify-archive recovery/archive --genesis-hash <hash>
   humanity genesis-test verify --network <network_id> --work recovery/
   ```

### Stage H — Transparency

1. The coordinator now releases the baseline (Section 2.2).
2. Compare recovered figures with the baseline.
3. Produce the report:

   ```
   humanity genesis-test report --work recovery/ --baseline baseline/ --out GENESIS_TEST_REPORT_<n>.md
   ```

4. Publish the report in the repository (for example `docs/genesis-test/reports/`), in the next archive snapshot and through the network health dashboard ("Last successful recovery exercise").

---

## 6. Acceptance criteria

The Genesis Test passes only if **all** of the following hold. Each must be marked Pass, Fail or Not tested with evidence.

- [ ] 100% of previously finalized messages recovered (content or a verifiable tombstone with a valid notice where content was suppressed at all sources).
- [ ] 100% of finalized block hashes match the baseline.
- [ ] No silent historical modification occurred.
- [ ] Historical certificates remain verifiable.
- [ ] Search indexes reconstructed.
- [ ] A new public explorer is available.
- [ ] The original cloud infrastructure was not used.
- [ ] Original founder credentials were not used.
- [ ] Original publisher keys were not used.
- [ ] Original moderation operator keys and the original moderation team were not used.
- [ ] Governance succession followed the published rules ([GOVERNANCE.md](GOVERNANCE.md)).
- [ ] New messages can be finalized.
- [ ] Independent archive replication resumed.
- [ ] Recovery from an institutional deposit alone was demonstrated (version 1.1 addition, specification Section 31).
- [ ] The storage-outage scenario was run.

Engineering targets (reported, not pass/fail unless stated by release criteria):

- Recovery Point Objective for finalized messages: zero data loss.
- Recovery Time Objective: under 24 hours for an archive of up to 100,000 text messages, subject to testing.
- Recovery Point Objective for unpublished submissions: not guaranteed.

The report must disclose every unmet criterion.

---

## 7. Recurrence

Run the Genesis Test:

- Before the first production release.
- After major governance changes.
- After major protocol upgrades.
- At least annually once the network is operational.

Publish all historical results, including failures.

---

## 8. Report template

```markdown
# Genesis Test Report — <network_id> — Run <n>

## Classification
- [ ] Independent validation (recovery team independent of the founding operator)
- [ ] Rehearsal — not independent (state why)

## Dates
- Disappearance start (T0, UTC):
- Recovery complete (UTC):
- Total recovery duration:
- Duration per stage A–H:

## Participants
- Test coordinator:
- Recovery team (names or pseudonyms, affiliations as disclosed):
- Disappearance custodian:
- Witnesses that signed the transition (key_id):
- New publisher (key_id):
- New moderation operator (key_id):
- Statement that the founder and founding operator did not participate:

## Scenario
- Storage-outage scenario: separate pass / whole test / not run
- Withdrawal window used on test network:

## Baseline vs recovered
| Figure | Baseline | Recovered |
| ------ | -------- | --------- |
| Archive size (bytes) | | |
| Finalized blocks | | |
| Finalized messages | | |
| Tombstones | | |
| Latest finalized block hash / height | | |
| Missing finalized messages | — | |
| Integrity failures | — | |

## Sources found and used
| Source | Type | Reachable | Used | Notes |
| ------ | ---- | --------- | ---- | ----- |

## Dependencies used
(software, versions, infrastructure providers, domains)

## Verification results
- TypeScript verifier: (summary, issue codes)
- Python reference verifier: (summary, issue codes)
- Agreement between verifiers: yes / no
- Timestamp proofs: (counts by status)

## Governance
- Transition hash:
- Epochs: e → e+1
- Reason:
- Verification output of `humanity governance verify-transition`:

## Continued operation
- New message id:
- New block hash / height:
- Witness certificate signers:
- Replication targets confirmed:

## Acceptance criteria
| Criterion | Result | Evidence |
| --------- | ------ | -------- |

## Deviations from the runbook

## Unresolved limitations

## Signatures
(coordinator and observers; optionally signed with their keys)
```
