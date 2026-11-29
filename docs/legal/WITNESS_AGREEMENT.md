> **DRAFT — prepared for review by qualified legal counsel. Not legal advice. Not reviewed.**
>
> Prepared with AI assistance. Operational context: [GOVERNANCE.md](../../GOVERNANCE.md), [docs/human-tracks/WITNESS_ONBOARDING.md](../human-tracks/WITNESS_ONBOARDING.md), [docs/human-tracks/KEY_CEREMONY.md](../human-tracks/KEY_CEREMONY.md). No organization has agreed to these terms.

# Witness Agreement — Draft

## 1. Parties

1. The project's legal entity (to be formed), or, until it exists, the arrangement is a non-binding statement of intent between the Witness operator and the other Witness operators.
2. The Witness operator: an organization or individual that controls a Witness key listed in a governance epoch.

## 2. Nature of the role

A Witness is an explicitly authorized independent participant that validates and signs checkpoint proposals and governance transitions [S§9, S§12.2]. Witness authority comes from the operator's public key being listed in an epoch configuration, not from this agreement. This agreement records the operator's commitments; it cannot grant or remove protocol authority, which only a governance transition can do.

## 3. Witness operator commitments

### 3.1 Independence

1. Operate the Witness independently of the publisher, other Witnesses, moderation operators and the founder.
2. Declare any control, ownership, employment, funding or family relationship with other role holders, and notify changes promptly.
3. Not share administrative credentials, infrastructure accounts or key material with any other role holder.

### 3.2 Verification and signing

1. Sign a block only after performing every check required by the specification [S§9.2], using released software whose authenticity has been verified.
2. Persist the full block body and the signing decision before returning a signature.
3. Never sign two different blocks at the same epoch and height.
4. Before signing a governance transition, persist an epoch seal and refuse further proposals for the sealed epoch; never seal below a height already signed [PROTOCOL.md Section 7.4].
5. Decide independently. Not sign under pressure from any party, including the founder.

### 3.3 Key custody

1. Generate and hold the Witness key according to the key ceremony guide, offline or hardware-backed.
2. Never store the key with another Witness's key or in the publisher's infrastructure.
3. Report suspected compromise immediately to the other Witnesses and through the security contact.

### 3.4 Availability

1. Aim for availability sufficient for the network's publication interval (target to be agreed; for example responding to proposals within a few hours).
2. Give at least 60 days' notice before voluntary exit when possible, and cooperate in a transition that removes the key.

### 3.5 Records and transparency

1. Retain signing decisions and stored block bodies for the life of the network or hand them over on exit.
2. Make signing decisions available for ambiguous recovery [GOVERNANCE.md Section 7].
3. Participate in the Genesis Test when asked, including signing a succession transition for the test network.

### 3.6 Content

1. The Witness stores certified block bodies, which contain public messages. The Witness may hold redacted bodies with tombstones under its own local policy, but must have verified the full block before signing.
2. The protocol requires the Witness to hold full content at signing time; how this interacts with a later legal requirement to remove content is open question 4.

## 4. Project commitments

1. Publish protocol documentation, software releases with signatures, and test vectors.
2. Never ask the Witness to sign anything it has not verified.
3. Never hold or request the Witness's secret key.
4. Disclose all role holders and their independence status publicly.
5. Cover agreed infrastructure costs if a sponsorship arrangement exists, without any condition on signing decisions.

## 5. Removal

A Witness may be removed through a governance transition signed by the quorum, for the reasons in [GOVERNANCE.md](../../GOVERNANCE.md) Section 6.2. Removal does not require the Witness's consent. The agreement ends when the key is removed.

## 6. No compensation conditional on decisions

Any payment to a Witness must be independent of its signing decisions.

## 7. Open questions for counsel

1. Liability of a Witness for certifying a block that contains unlawful content that passed moderation.
2. Whether Witness operators should be indemnified, by whom, and whether that is feasible for a nonprofit.
3. Whether this agreement is enforceable before the legal entity exists, and what form a pre-entity arrangement should take.
4. Witness obligations when it must hold full content to verify a block but local law later requires removal.
5. Governing law and dispute resolution for operators in different jurisdictions.
6. Whether Witness operators acting in different countries create obligations (for example data protection) for each other or for the project.
7. Sanctions and export control considerations in selecting Witnesses across at least three jurisdictions [S§44.2 H1].
