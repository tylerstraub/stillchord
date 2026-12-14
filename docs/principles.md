# STILLCHORD charter

**Adopted 14 December 2026 · Revision 1**

Two strangers should be able to find each other, agree on work and settle or recover it while every computer operated by the original developers is offline.

These ten principles govern the protocol, its reference implementations and the claims we make about them. They apply to new designs today. The [roadmap](../ROADMAP.md) records the work remaining in the alpha.

## Dependence on infrastructure

1. **No mandatory STILLCHORD server.** Participants must be able to read and submit operations without a project gateway, hosted UI, account, relay or signing service. A provider may offer convenience. Losing it must leave a documented alternative.
2. **No mandatory STILLCHORD-operated indexer.** Search results are leads. A client with a trusted service reference must be able to resolve current authority and state directly. Anyone must be able to build a competing index from public data.
3. **No proprietary settlement currency.** STILLCHORD requires no native token. Terms must identify the asset, denomination and amount explicitly. Each adapter must disclose its supported assets, fees and underlying network costs.
4. **No mandatory AI provider or model family.** A human, a deterministic program and an agent must have access to the same protocol operations. No model output alone grants authority.

## Authority and failure

5. **No privileged coordinator for ordinary operation.** Discovery, assignment, acceptance, settlement and recovery must work without a project administrator. An operator may control its own service. Parties may explicitly appoint a reviewer for subjective work and must specify what happens if that reviewer disappears.
6. **No indefinite authority for an autonomous agent.** Every delegation must identify its principal, permitted actions, scope, limits, revocation path and finite end. Renewal requires fresh authorization. Expiry blocks new commitments while preserving the parties’ existing obligations and recovery rights.
7. **Every agreement must define termination and recovery.** Before acceptance, specify deadlines, the clock, terminal outcomes, who can invoke each transition and where assets go. At the cutoff, reject late performance. Anyone may trigger a deterministic overdue refund to the agreed recipient. Calling it confers no discretion over the funds.
8. **Every consequential action must have independently verifiable authorization.** A verifier must be able to check the actor, authority, scope, exact terms, evidence and whether the action was already consumed. A signature proves who signed. It cannot establish the truth of a claim about cargo. Keep subjective judgments explicit.

## Independence over time

9. **Anyone must be able to implement a compatible client.** Publish versioned formats, validation rules, examples, negative cases and expected outcomes. No private SDK, registration or permission from the original authors may be necessary for interoperability.
10. **The protocol must survive the disappearance of its original developers.** Participants must be able to start fresh, continue old work and recover funds without our domains, infrastructure, keys, repositories or intervention. Document upgrade powers, independent distribution and a way to finish existing agreements under their accepted rules.

## Applying the charter

Every change affecting authority, custody, availability or interoperability should name the principles it touches, identify any new dependency, and show what happens when that dependency disappears. Include a failure case and reproducible evidence. Label simulations and unresolved gaps in the [evidence record](../research/README.md). A centralized test fixture is acceptable when its scope is explicit.

A proposal that conflicts with a principle must either change or explicitly propose a charter amendment. Record the rationale, affected agreements, migration and recovery consequences, revision and date in a public review. An amendment cannot silently rewrite accepted terms.

**Safety and progress are separate promises.** An overdue order cannot pay late. A refund still needs a functioning network and someone willing and able to submit a transaction. The charter removes dependence on a particular operator. It cannot guarantee progress during a total outage.
