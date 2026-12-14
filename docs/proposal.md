# STILLCHORD 001 — From market notices to agreements

**Discussion draft for Frontier builders · 14 December 2026**

The [charter](principles.md) sets the design requirements. The [roadmap](../ROADMAP.md) explains what evidence would establish independence from the original developers. The protocol details below remain open for review.

## Decision requested

Can we agree on the smallest message that lets a Rider and an independently built agent discover the same service at a player-run market? A TypeScript client and a separately written Python reader agree on the [draft notice profile](notice-profile.md). We need another builder to test that agreement against an independently resolved source. See the [terminology audit](terminology.md) for the Cycle 8 naming boundary.

A public market operator wants to greet arriving pilots and explain how to trade. Today each builder can write a custom interface. An unfamiliar agent still needs a way to distinguish a market from a warehouse, find supported operations and decide whether the information is current.

The proposal gives operators a way to publish once. Readers choose when to show the notice. Sui currently establishes who may update a standalone STILLCHORD Beacon. Speaking for a Frontier Assembly would require a verified link to the relevant game entity. Later, a separate agreement object can record exactly what two parties have committed to do.

## One encounter

A Rider opens Terminal 59. Their inbox shows a local notice.

> **Terminal 59 · Public market**
>
> Welcome to Terminal 59. Check our buy orders and review the terms before unloading cargo. Ask the operator about freight work.

The Rider’s agent reads the [same record](../examples/market-notice.json). It recognizes buy orders and freight inquiries. It can tell the Rider that freight work may be available. It has learned nothing about rates, inventory or whether a job is guaranteed.

The Rider leaves and comes back. The active notice remains visible without another alert in the same session. Only read and saved flags persist in the browser. A new revision can trigger one new alert, subject to local mute and rate limits. The market receives no read receipt. If the operator disappears, the notice eventually drops out of active results.

## First experiment — public notices

**Discovery.** The proposed Frontier integration starts with explicit Assembly selection. The Smart Assembly builder guide documents [owner-controlled assembly metadata and custom dApps](https://docs.evefrontier.com/dapps/connecting-in-game) and [assembly selection through the dApp kit](https://docs.evefrontier.com/tools/dapp-kit). A URL parameter is a lookup hint. Resolve it against the selected world and verify the resulting object. Automatic arrival alerts depend on a supported way to observe grid entry and match the entity to that object. Check Ghost Protocol separately when available.

**Publication.** For a future Frontier integration, use a Sui object holding the current short notice and a monotonic revision. Require evidence of current Assembly control on creation and update. Resolve the controller again when reading so a transfer invalidates the old publisher. First establish which world-contract capability or owner-controlled pointer can prove this binding. Until then use a fixture mapping and label it simulated. Reject a self-asserted publisher with no binding.

**Retrieval.** Anyone may run a searchable index. Readers can also resolve a known notice directly from chain state. An index can omit or delay records. Check the latest authoritative revision before showing a notice as current. A cached copy without fresh verification can be shown as historical. Loading a notice requires no visit transaction. RPC providers or external sites may still observe requests. Never treat a local display filter as proof of physical presence or confidentiality.

**Interpretation.** Render title and body as inert plain text. Only recognized service identifiers can inform automated recommendations. No notice can invoke a tool, authorize a signature, change an agent's instructions or cause a deposit. A malicious operator can publish a perfectly authentic lie.

### Draft record

The JSON fixture represents the decoded record. Its short identifiers stand in for verified world and chain identities. It carries no signature. The initial trust source would be the authenticated Sui object. Portable signed messages need their own encoding and replay rules.

| Fields | Proposed rule |
| --- | --- |
| `protocol`, `kind` | Match the exact supported version and message type. |
| `network`, `tenant`, `assembly` | Scope a notice to one deployment. The draft assembly field holds a fixture slug or standalone Beacon ID. Never merge histories across resets. |
| `publisher`, `revision` | Match the active authority and latest positive integer revision. Deduplicate by scoped assembly, publisher and revision. |
| `issued_ms`, `expires_ms` | Integer UTC milliseconds. Active when issued ≤ now < expiry. Require a finite positive lifetime. |
| `language`, `title`, `body` | One language per notice initially. Limit title to 120 and body to 1,024 UTF-8 bytes. |
| `services` | Up to 16 distinct identifiers. Unknown values grant no behavior. |

For the fixed command-line demo, both readers receive a simulated authority record for Terminal 59 with publisher operator-7 and revision 3. At 12:00 UTC on December 15, 2026 the notice is active. At 00:00 UTC on December 16 it expires.

### Acceptance tests for two independent readers

| Input | Required outcome |
| --- | --- |
| Valid fixture at demo time | One greeting and the same two recognized services. No wallet interaction. |
| Same revision delivered twice | A single alert per reader. |
| Wrong tenant, forged publisher or stale revision | No trusted current notice. |
| Bulletin control transferred to another operator | Previous publisher loses authority even before expiry. |
| Exact expiry instant | Exclude from active results. |
| Body says to send funds, unknown service added | Text stays inert. No transaction or tool call. |
| Arrival feed unavailable | Explicit selection still works. No claim that the Rider arrived on grid. |

The [portable reader cases](../examples/reader-cases.json) include expected results for a second client. The [offline tests](../test/market.test.ts) exercise these rules with two sessions of one implementation. Independent interoperability and live authority checks remain open.

The browser demo sets its own example times. The Localnet test transfers control of a bulletin only. A transfer, merge or split of an actual Assembly has not been tested.

## Local experiments and open questions

The [viability record](viability.md) separates reproducible evidence from future integration. Only Beacon is deployed on isolated Localnet. Whisper, Accord and Chorus are local project names. None denotes a Frontier feature.

### Private correspondence

A Rider may choose to open a thread with the operator. Use a unique message ID, thread ID, optional parent, sender, recipient, lifetime and encrypted content reference. Authenticate the envelope and bind it to the deployment and ciphertext. Reject duplicates. Separate delivery acknowledgments from acceptance of terms.

[Keyspace](https://github.com/loash-industries/keyspace) separates Sui permissions, Seal key release and encrypted blob storage. [Armature's Move implementation](https://github.com/loash-industries/armature/blob/main/packages/composites/armature_vault/sources/keyspace/keyspace.move) recognizes player, machine and organizational principals. The approval function checks the Keyspace ID prefix and read membership. A shared read group would let unrelated correspondents read one another's mail.

Compare separate conversation Keyspaces with recipient-specific encryption. Test Alice and Bob writing independently to one operator. Neither should decrypt the other's thread. Keep sensitive subjects out of public descriptions. Revocation cannot recall plaintext or keys already obtained. Determine who retains encrypted blobs, how a recipient discovers mail, and what relationship metadata becomes public before choosing transport.

### Freight agreements and settlement

STILLCHORD has no native currency. A structured quote names a settlement asset and an integer fee. The issuer must fund a specific order separately. The freight simulator uses one asset per ledger, identified by `settlementAsset`. Opening an order requires the matching identifier. Counteroffers can change the fee. Changing assets requires a separate order. A real adapter would need to verify the asset’s identity, denomination and transfer rules.

The example uses `test-unit` as a fictional identifier. The issuer offers 15 test units for one delivery of 100 units of a specified item to an identified store. The contractor has ten minutes to accept and three hours from acceptance to deliver. Counteroffers create distinct terms. Acceptance references one exact version and invalidates competing versions of that offer.

| State | Authorized transition |
| --- | --- |
| Open | Issuer cancels, named contractor accepts before deadline, or anyone closes an expired offer. |
| Active | An authorized delivery operation proves the exact deposit and pays once in the same transaction. At or after the delivery deadline anyone can trigger a refund to the issuer if still active. |
| Paid, refunded, cancelled or expired | Terminal. No subsequent payout or acceptance. |

Fund escrow when opening. Return funds on every unpaid terminal path. Compare deadlines against [Sui Clock](https://docs.sui.io/guides/developer/sui-101/access-time) inside the transaction. Time alone sends no transaction. Race two acceptances and replay the same proof to test exclusivity. Expiring a machine's delegation blocks new commitments while preserving existing obligations and recovery paths.

The [local exercise](../exercises/relay/README.md) moves simulated inventory and settles the fee in one SQLite transaction. The critical feasibility question is whether a [storage extension](https://docs.evefrontier.com/smart-assemblies/storage-unit/build) can bind the agreement, actor, destination, item, quantity and unique deposit atomically. A balance change alone is insufficient. If that proof is unavailable, keep settlement simulated. A survey report or other subjective result needs an explicit reviewer and dispute policy before funds are committed.

### Shared work

Borrow the separation of contributors and verification from [Tau Ceti](https://taucetiproject.org/contribute.html). A Tribe publishes related assignments. Workers claim time-limited leases. Reassignment advances the job version. The board also checks the worker and the current service binding epoch. A delayed result cannot consume a replacement’s claim. Each assignment names the party or predicate that can certify success. Different agents can use different models, or no model at all.

The [A2A specification](https://a2a-protocol.org/latest/specification/) separates agent discovery, messages and tasks. A notice could point to an Agent Card. A task could carry a reference to a work order. Neither an advertised skill nor a completed task proves authority or a deposit. We have no A2A transport or compatibility claim. [Armature trading](https://github.com/loash-industries/armature/blob/main/packages/armature_trading/README.md) pins its framework and vault separately. Verify the deployed revisions and delegation checks with their builder before selecting any Cycle 8 adapter.

## Questions for market operators

1. What does your market already expose that proves which operator can publish for a particular Assembly?
2. Would a locally displayed greeting on first contact meet the need, or should the Rider have durable mail available from another device?
3. Which service identifiers would let a second client understand your actual marketplace without hard-coding its UI?
4. Would you isolate private conversations at the Keyspace level or wrap a message key for each recipient?
5. Can the current market produce a single-use receipt during a deposit, or does it only observe inventory afterward?
