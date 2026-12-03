# Human Decisions and Tasks — Status

Work that only people can do. AI agents prepare material; **the project operator makes contact and decisions**. No agent contacts people or organizations, creates accounts or makes commitments on the project's behalf without explicit authorization (AGENTS.md).

HMP 2 needs no legal entity, foundation, Witness recruitment, moderation operators or institutional agreements (HIP-0001 Section 5). The HMP 1 tracks (H1–H8) are closed; their material is preserved at tag `hmp1-final`.

**Last updated:** 2026-12-02.

| Item | Why | Status | Prepared material |
| --- | --- | --- | --- |
| Start the public network `humanity` | Irreversible: published memories can be copied indefinitely | Done 2026-12-03: release v2.0.0 deployed on humanmemoryprotocol.org by an AI agent under the operator's delegation | [DEPLOYMENT.md](../operations/DEPLOYMENT.md) |
| Official relay policy | Proof of work, rate limit, content check | Decided: 16 bits for memories, 100 events per client per day, content check on | `HMP2_POLICY_JSON` in `apps/api/wrangler.toml` |
| OpenTimestamps submission | Proof of time; contacts public calendars | Decided: on for `humanity` | `ANCHORING_ENABLED`, `ESPLORA_URL` |
| Independent relays and Guardians | The network must not depend on one deployment | Not started | [HMP2_NODE.md](../operations/HMP2_NODE.md), the website's *Keep a copy* page |
| Founding memories | An empty archive invites no one; contributions must be real and consented | Not started | [collections/founding/README.md](../../collections/founding/README.md) |
| Era Context drafts | Human editing before any release | Not started | [context/README.md](../../context/README.md) |
| Security review | Independent review of protocol, node and website | Not commissioned (decided 2026-11-30); software labeled "not audited" | [THREAT_MODEL.md](../../THREAT_MODEL.md) |
| Counsel review (optional) | Website and future store apps | Not started | [PRIVACY.md](../../PRIVACY.md), [docs/legal/README.md](../legal/README.md) |
| Destroy what HMP 1 and the old preview left | Four Witness keys and one publisher key, now useless | Mostly done 2026-12-03: the Worker `humanity-preview` (with three unused HMP 1 secrets) and the D1 databases `humanity-preview-2` and `humanity-preview` were deleted. Left for the operator: the five keys kept outside the repository | — |
| First release keys | Releases must be signed before the public network (SPECIFICATION Section 10) | Done 2026-12-03 in software on the operator's computer (SECURITY.md rule 3 exception); to be replaced by a hardware Ed25519 key and an offline post-quantum key | [RELEASES.md](../operations/RELEASES.md) |
| Security contact | Reports must reach maintainers privately | Done 2026-12-03: GitHub private vulnerability reporting enabled | [SECURITY.md](../../SECURITY.md) |
| Independence Test | Proof that the network works without its creators | Not started (needs the public network and independent operators) | [INDEPENDENCE_TEST.md](../../INDEPENDENCE_TEST.md) |

## Log

| Date | Change | By |
| --- | --- | --- |
| 2026-11-29 | HMP 1 tracks H1–H8 created; none started | AI agent (prepared) |
| 2026-11-30 | HMP 1 retired (HIP-0001); tracks replaced by this list. Test relay and website on `humanity-preview-3` deployed with operator approval | AI agent (prepared), operator (decided) |
| 2026-11-30 | Step 6 decided by an AI agent under the operator's delegation; release tooling and launch steps prepared; launch left to the operator | AI agent (decided, prepared), operator (delegated) |
| 2026-12-02 | The operator decided the project has no test network; documents and configuration describe only the production deployment | Operator (decided), AI agent (prepared) |
| 2026-12-03 | Release keys created, security contact enabled, D1 database `humanity` created; the operator delegated the launch to an AI agent | Operator (decided), AI agent (done) |
| 2026-12-03 | The public network `humanity` started on humanmemoryprotocol.org from release v2.0.0 (commit 828ba96), checked with `release:verify --live` | Operator (decided), AI agent (done) |
| 2026-12-03 | Old preview Worker `humanity-preview` and database `humanity-preview-2` deleted | Operator (decided), AI agent (done) |
| 2026-12-03 | Old HMP 1 database `humanity-preview` deleted | Operator (decided), AI agent (done) |
