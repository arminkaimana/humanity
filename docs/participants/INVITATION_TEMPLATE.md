# Invitation Template

**Use:** a starting point for a person who wants to invite an institution or an independent operator to become a Witness or a Guardian. **Nobody has been sent this text.** The project does not send invitations automatically, and no AI agent may contact anyone on the project's behalf without explicit operator authorization (AGENTS.md). Whoever sends it speaks for themselves; adapt it, keep it honest, and do not promise anything the project has not decided.

Do not overstate the project's status. As of this version: the software is implemented and tested but not audited; the preview network has no independent Witnesses; the agreements are unreviewed drafts; there is no funding to offer.

---

**Subject:** An invitation to help preserve an open archive of messages to future generations

Dear [name or team],

I am writing to ask whether [organization] would consider taking part in HUMANITY, an open-source archive in which people write messages to future generations. The archive is designed so that no single organization, including its founders, can erase or rewrite it. That only works if independent institutions hold and check it.

There are two ways to take part:

- **Guardian** — keep a verified copy of the archive. It needs no permission, no agreement and no disclosure of identity: a small server or even a workstation that syncs once a day is enough. Every block is checked cryptographically against a published trust root, so you never have to trust us.
- **Witness** — one of a small set (the target is four) of independent operators who check and sign every new block before it becomes final. This is a real responsibility: a reliable HTTPS server, a carefully kept key, timely responses, and a public description of your organization (type, country, hosting provider) so that others can judge independence. Witnesses are admitted only by the existing Witnesses, through a public, signed governance procedure.

Why [organization]: [one or two specific sentences — your mission, your preservation experience, your independence from the project, your jurisdiction].

What it involves in practice:

- One command prepares a node: `humanity join guardian ...` or `humanity join witness ...`. The guides are in the repository: docs/participants/GUARDIAN_GUIDE.md and docs/participants/WITNESS_GUIDE.md.
- Witnesses run on the test network for at least 30 days before any decision.
- Nothing is published under your name without your consent. You can leave at any time.

What it does not involve: no payment, no cryptocurrency or token, no advertising, no data sale, no exclusive commitment.

Honest status: [state the current status in plain words, for example "the software works and is tested, but has not yet been independently audited, and the network is still a preview without independent Witnesses"].

Source and documentation: [repository URL]. Network and trust root: [network id], genesis hash [hash] (please verify it through [independent channel]).

If this is of interest, I would be glad to answer questions or to walk through a test installation with your team.

With best regards,
[name, role, how to reach you]

---

## Before sending

- [ ] The operator has authorized this contact, and it is recorded in [../human-tracks/STATUS.md](../human-tracks/STATUS.md) (track H1 or H4).
- [ ] The recipient is not connected to the publisher, an existing Witness, a moderation operator or the founder in a way that breaks independence (for Witness invitations).
- [ ] The status sentence is current and accurate.
- [ ] The genesis hash is given with an independent way to verify it.
- [ ] No promise of funding, listing, timing or selection is made.
