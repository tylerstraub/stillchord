# Roadmap to independent operation

**14 December 2026 · Starting point [0.1.0-alpha.1](CHANGELOG.md)**

Our finish line is a live exercise. Two independent operators, including one using a client written outside this project, complete a new agreement and recover an abandoned one while the founding team stays offline. A fresh participant must be able to join during the outage.

The [ten principles](docs/principles.md) are adopted. **The independence test is still open.** Progress depends on evidence. There are no promised launch dates.

## First Signal trials

We’re starting with the smallest part of the independence goal. Can two tools agree on a service’s advertised capabilities while the founders are offline? These trials inform the milestones below. They leave the [charter](docs/principles.md) unchanged.

| Trial | Evidence required | Status |
| --- | --- | --- |
| [01 · Local exchange](exercises/first-signal/README.md) | Swap Python and Node roles, verify signed replies, reject invalid deliveries and recover a lost answer after restart. | Passed locally with supplied contacts and one test harness. |
| 02 · Independent implementation | Exchange a signed query and disclosure with a separately maintained DIDComm implementation. Record any custom code, unsupported fields and replay behavior. | [Local SDK exchange passed](exercises/interop/README.md) · independent operator pending |
| 03 · The cost of a signal | Compare existing authority evidence, a minimal binding and an indexed directory. Measure registration, rotation and recovery costs on Localnet. | [Local controls measured](exercises/cost/README.md) · Frontier evidence open |
| 04 · Lights out | Stop the simulated project listing, change controllers and interrupt access to the trusted Localnet node. | [Local checks passed](exercises/lights/README.md) · supplied contact, sponsor tested separately, founder-offline trial open |
| 05 · Player mail | Compare Rider and Agent views of one greeting signed by a local demo key. | [Browser checks passed](demo/README.md) · simulated arrival |

Before selecting a format, invite another builder to attempt the exchange from published instructions alone. Record setup effort and every dependency on the founding team.

### Who pays for discovery and recovery?

Aim for zero on-chain writes per greeting, capability lookup or ordinary message. Account separately for hosting, data access and any registration or key updates. First test whether existing authority evidence can eliminate a new Move package.

- **Finding a service.** Let competing indexers search and rank results. Given a trusted reference, test whether a fresh client can check current authority directly through [Sui data access](https://docs.sui.io/develop/accessing-data). Compare the storage and update costs of maintaining equivalent search data on chain. Record what becomes unavailable when search disappears.
- **Paying for writes.** [Sponsorship](https://docs.sui.io/develop/transaction-payment/sponsor-txn) shifts a transaction’s gas cost to the sponsor. Record the payer, computation, storage, rebates and net [gas cost](https://docs.sui.io/develop/transaction-payment/gas-in-sui) per operation. Separate fixed setup from the cost of each additional visitor. Localnet figures cannot predict live prices.
- **Losing a sponsor.** Test a player with no SUI, a replacement sponsor and a self-funded caller separately. Identify who can submit an overdue refund and who pays. If nobody can fund it, report recovery as pending even when late payment is already blocked.

## Where we stand

| Capability | Evidence today | Dependency to remove or verify |
| --- | --- | --- |
| Beacon | [Standalone Sui Localnet bulletin](docs/localnet.md) and two [notice readers](docs/notice-profile.md) | A trusted adapter supplies the current object and controller. The demo embeds fixtures. |
| Service identity | [False Dawn](exercises/false-dawn/README.md) and [Blackout](exercises/blackout/README.md) reject ambiguous or stale authority | A coordinator supplies the registry, clock and changes of location. |
| Whisper | [Encrypted two-sender trials](exercises/relay/README.md#whisper) | One host controls test keys, the directory and message delivery. |
| Chorus | [Lease and reassignment tests](docs/assignment.md) | One SQLite store serializes claims and a local verifier accepts results. |
| Accord | [Freight races and refunds](exercises/relay/README.md#accord) and a test-only Move model | One simulated warehouse moves inventory and pays. No Frontier deposit proof exists. |

## Sequence

The broader milestones start with service identity. Shared work and private mail can then progress in parallel. Escrow follows shared authority. Bring those paths together for the independent network trial. Research Frontier integration throughout, and keep its results separate.

| Milestone | Evidence required to advance |
| --- | --- |
| 1 · Discovery | Two clients can find the genuine service without the project index. |
| 2 · Authority | Independent callers replace an offline worker and reject stale authority. |
| 3 · Settlement | A matching deposit pays once. A stranger can recover an overdue order for its issuer. |
| 4 · Correspondence | Independent participants can switch mail providers without losing control of their keys. |
| 5 · Independence | Two successful [founder-offline exercises](#founder-offline-exercise) on a shared test network. |
| 6 · Frontier | Independent evidence of service control and atomic delivery in the target world. |

## 1 · Resolve a service from a cold start

**Next work · Principles 1, 2, 8, 9**

Start with a known service reference and an untrusted search result. Prove that a reader can identify the right desk even when a convincing copy advertises a higher revision.

- [ ] Specify a portable service reference. Include network and tenant, package identity, service and bulletin identifiers, controller evidence, binding generation and validity window. Document who authenticates the initial reference and how a reset invalidates it.
- [ ] Extend the [reader cases](examples/reader-cases.json) with two same-title markets, a stale index, a missing source, controller A → B → A, a detached Section with two possible successors and a world reset. Distinguish verified, absent and uncertain results. Uncertainty grants no authority.
- [ ] Give a second implementer the specification and vectors alone. Compare its decisions with the reference reader against independently resolved state. Repeat with the project index and website unavailable.

**Pass when** both clients agree on every decision and cite the same evidence. An unsupported successor must suspend new commitments. A trusted reference is a starting assumption. Record how it was obtained. Direct lookup alone does not establish global discovery or Frontier ownership.

## 2 · Move shared authority out of the simulator

**After 1 · Principles 4, 5, 6, 8**

- [ ] Implement scoped, revocable delegation and shared assignments in Move. Use authenticated callers, chain time, binding generations and expected versions. Specify authority limits and the evidence required for each task.
- [ ] Replace the coordinator’s lease decisions with independently submitted transactions. Race two claimants, disconnect the winner, replace it at expiry and replay its delayed result. Repeat after revocation and service relocation.

**Pass when** one claim wins, only the valid holder can complete work and an independent reader can reconstruct the outcome after losing a reply. Demonstrate this with a deterministic client and no shared project database. A Localnet run establishes contract behavior only.

## 3 · Settle and recover without the issuer online

**After 2 · Principles 3, 5, 6, 7, 8**

- [ ] Port the versioned escrow rules to shared objects with test assets. Bind the issuer, contractor, asset, amount, destination, item, quantity and deadlines. Exercise two distinct settlement assets in separate orders.
- [ ] Require a single transaction to move inventory, consume the unique deposit and pay once. Race duplicate deposits, cancellation and acceptance. Test the exact deadline, missing recipient, expired delegation and an unrelated caller racing to close.
- [ ] Give independent clients enough public information to find recoverable orders, estimate costs and submit closure. Measure who pays for recovery and how long funds remain locked when nobody calls.

**Pass when** an independent observer reconciles both inventory and settlement balances after each race. The issuer can disappear without gaining a veto over payment or recovery. No caller can redirect a refund. Keep subjective work outside automatic payout until an explicit dispute and timeout policy exists.

## 4 · Make correspondence portable

**Can proceed after 1 alongside 2 and 3 · Principles 1, 2, 4, 8, 9**

- [ ] Specify key discovery, identity binding, rotation, revocation, replay scope, retention and exposed metadata. Compare conversation-specific Keyspaces with recipient envelopes using the same privacy cases.
- [ ] Run separate clients with separate key custody. Take a relay offline, switch delivery paths, retry delayed mail and reject altered packets. Preserve the distinction between an acknowledgment and acceptance.

**Pass when** two correspondents reach one operator without a shared mailbox administrator, neither can decrypt the other's thread and loss of the preferred relay does not strand an existing order. Document remaining availability and confidentiality assumptions.

## 5 · Remove the founders from the operating path

**After 1–4 · Principles 1, 2, 5, 9, 10**

- [ ] Publish a versioned protocol specification, conformance suite and deployment manifest. Include package and object identities, supported versions, independent verification instructions and recovery procedures. Rebuild from an independent mirror with the project repository unavailable.
- [ ] Inventory all powers to upgrade, pause, revoke, redirect fees, change registries or block settlement. Document holders and loss scenarios. Prove that losing every founder key cannot prevent ordinary use or trap old obligations. Resolve any unilateral power over accepted terms before claiming independence.
- [ ] On a separately authorized shared test network, use unrelated operators with independent keys, clients, funding and network endpoints. Run the [founder-offline exercise](#founder-offline-exercise) twice, switching operators and disabling a different provider.

**Pass when** both runs succeed without intervention. Report the exact client and network versions, test assets and remaining external dependencies. This establishes independence only for the tested scope.

## 6 · Verify the Frontier boundary

**Research can start now. A Frontier claim requires 1–5 and this evidence. Principles 5, 7, 8, 10**

- [ ] Establish the actual world, package and controller evidence for an Assembly and its Sections. Observe separation, sale, merge and reset. Test whether an existing order retains its destination and recovery path when the service moves.
- [ ] Verify whether a supported storage operation can atomically bind a unique deposit to the agreed terms and payment. Repeat the founder-offline exercise with the verified adapters and obtain independent security review before any real-value use.

**Pass when** a third party verifies continuity and the deposit from authoritative game state. If either proof is unavailable, keep the corresponding feature explicitly standalone or simulated. A balance delta, player report or screenshot cannot substitute for the deposit proof.

## Recording progress

For every milestone, link a dated report from this document. Record the responsible implementers, versions, initial trust assumptions, independent observations, failed attempts and reruns. Mark a milestone complete only when its pass conditions hold. Reopen it if a change introduces a new mandatory operator or invalidates the evidence.

## Founder-offline exercise

Use fictional cargo and test assets. Keep the network and independent participants running. The test removes the founders, including any service they operate elsewhere.

1. **Prepare.** Independent operators record their client versions, starting balances, expected outcomes and public trust references. Leave one funded order active and one worker lease outstanding. Define the test window and a recovery target before the run.
2. **Disconnect.** Remove founder hosts, domains, Pages, repositories, gateways, indexes, relays, schedulers, signing services and administrator access from the participants’ paths. Withhold founder keys. Record dependency checks and outages without collecting secrets.
3. **Start fresh.** A participant with no cached state joins from an independent distribution, rejects a counterfeit listing, resolves the genuine service and exchanges a private quote. Fund and accept a new order during the outage.
4. **Complete.** Replace the missing worker after lease expiry. Reject its late result. Deliver against the new order and verify exactly one payment despite retries.
5. **Recover.** Allow the original order to expire with its issuer offline. Reject late payment. An unrelated participant closes it and proves the refund reached the original issuer. Repeat closure and verify no second transfer.
6. **Reconcile.** A separate observer checks final state, authority evidence, transaction references, elapsed time, fees and balances against the starting record. Record failures, dependencies and remedies. Publish only sanitized evidence.

Any required founder action, silent fallback to project infrastructure, unverifiable authority, duplicate transfer, stranded obligation or missed recovery target fails the run. A network halt makes the progress test inconclusive and requires a rerun. A safety violation remains a failure.

Even a successful run depends on available network consensus, reachable data, independent operators and someone paying transaction costs. Frontier-specific operations also depend on the game and its contracts. State these dependencies with every result.
