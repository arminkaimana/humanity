# Operational runbooks

Short procedures for situations operators will meet. Each one states what must never be done.

## Publication is waiting for Witness quorum

Symptoms: `/v1/network/status` shows `publication.in_progress` with `attempts` rising and `last_error` naming Witnesses.

1. Check each Witness: `curl https://<witness>/v1/witness/status`.
2. Ask the affected Witness operators to restore service. A Witness that was offline catches up automatically through the next proposal.
3. If a Witness reports `equivocation` or `conflicting_history`, stop and follow "Conflicting history" below.

Never lower the quorum, edit `publication_blocks`, or re-sign a block with a different header.

## Conflicting history (fork evidence)

Symptoms: a Witness returns `equivocation`, `humanity witness status` shows `equivocation_evidence > 0`, or a Guardian reports conflicting blocks at one height.

1. Pause publication (signed `POST /v1/admin/publication/pause`).
2. Preserve every conflicting object and the Witness evidence tables. Do not delete anything.
3. Notify all Witness operators and publish an equivocation alert.
4. Resolve through [GOVERNANCE.md](../../GOVERNANCE.md) (ambiguous recovery). Never silently choose a branch.

## Publisher key lost or compromised

1. Witnesses stop accepting proposals from the old key by signing a governance transition to a new publisher (`humanity governance propose-transition`, `sign-transition`, `accept-transition`, `assemble`, `import`).
2. If compromised, the Witness quorum also signs a key compromise notice and submits it to `POST /v1/admin/key-compromise`.
3. The new publisher starts with the recovered archive and index (`humanity rebuild-index`).

The original key is never needed. This path is rehearsed by `humanity genesis-test run`.

## Database lost

1. Restore the archive store (R2 or filesystem) or obtain any verified copy (Guardian, export, Witness archive).
2. `humanity import --from <copy> --dir <archive> --genesis-hash <hash>` if the store itself was lost.
3. `humanity rebuild-index --config publisher.json`.

Unpublished submissions in the lost database cannot be recovered (recovery point objective for unpublished submissions is not guaranteed). Inform affected authors through the receipt page once service resumes.

## Suppression request received

1. Check it against [POLICY-1.0.md](../moderation/POLICY-1.0.md) and the notice-and-action process in [docs/legal](../legal/LEGAL_FRAMEWORK.md).
2. Authorized suppression signers sign a notice; an operator administrator submits it to `POST /v1/admin/suppressions`.
3. The message disappears from this operator's interface or distribution; history and other holders are unaffected. Never claim the message has been deleted everywhere.

## Moderation queue overloaded

New submissions enter `temporarily_delayed` once `humanQueueCapacity` is reached. Add reviewers, or lower `globalDailySubmissions`. Never switch on auto-approval without a working classifier in production.

## Regular exercises

| Exercise | Frequency | Command |
| -------- | --------- | ------- |
| Verify the primary archive | daily | `humanity verify-archive --dir <archive> --genesis-hash <hash>` |
| Python cross-check | weekly | `python3 -I humanity_verify.py archive <archive> --genesis-hash <hash>` |
| Export and deposit | quarterly | `humanity export ...`, `humanity deposit record ...`, `humanity deposit verify ...` |
| Genesis Test | before launch, after major changes, at least yearly | [GENESIS_TEST.md](../../GENESIS_TEST.md) |
