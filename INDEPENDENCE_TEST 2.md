# The Independence Test

**Status:** Defined; not yet performed. Replaces the HMP 1 "Genesis Test" (preserved at tag `hmp1-final`).

HUMANITY succeeds when its creators are no longer necessary. The Independence Test checks that claim in public: the original infrastructure and the founder disappear, and the network keeps working.

## 1. What disappears

For the duration of the test, the following must not be used by anyone taking part:

- the domain humanmemoryprotocol.org and its website;
- the Cloudflare account, its relay, database and Worker;
- the original GitHub repository and account;
- the founder and anyone acting for the founder;
- every key the founder holds.

## 2. What must keep working

With only independent participants, public software copies (forks, release archives, the specification printed or deposited anywhere) and the archive copies they hold:

1. **Recover.** An independent person collects copies from at least two unrelated Guardians, verifies every event with two independent implementations (TypeScript and Python), merges the copies, and checks completeness against the latest manifests found.
2. **Serve.** At least two relays operated by unrelated people serve the recovered archive over HTTPS.
3. **Publish.** A new memory, written by a person who did not take part in building HUMANITY, is created, held, published to one relay and appears on another relay and in at least one Guardian.
4. **Retract.** That person retracts the memory with the same key; relays and Guardians that receive the retraction stop serving it.
5. **Timestamp.** A relay or Guardian commits to new events and obtains an OpenTimestamps proof; an independent verifier checks the inclusion proof and the Bitcoin attestation.
6. **Read offline.** The recovered archive is read as plain text with `hmp2_verify.py read` on a machine without network access.
7. **Change.** A HIP is written and published somewhere other than the original repository, and at least one participant runs software implementing it, showing that change does not depend on the original maintainers.

## 3. Evidence

Each step is recorded with the commands run, their output, the identifiers involved and the operator of each node (public description, no personal data unless agreed). The report states plainly what failed. A step that needed the original infrastructure counts as failed.

## 4. Criteria

The test passes when every step in Section 2 succeeds without anything listed in Section 1. A partial result is published as partial.

## 5. Preparation that is already possible

- `tools/humanity-cli/test/node2.test.ts` rehearses steps 1 to 4 locally: a relay disappears and a new Guardian rebuilds the archive from an export and from another Guardian.
- `python3 -I verifiers/python/hmp2_verify.py archive` and `read` cover step 6.

A real test needs independent operators and the public network, which do not exist yet ([ROADMAP.md](ROADMAP.md), step 8).
