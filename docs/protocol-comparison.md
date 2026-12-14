# First Signal · Protocol comparison

**Design research · 14 December 2026** · [Proposal 002](first-signal.md)

## Decision in brief

Try DIDComm v2 Discover Features first with a peer whose key we already have. Measure it against a direct signed question using the compact example. If the builders already expose A2A endpoints, also try ordinary A2A discovery and a direct message before asking them to support any new format.

The smallest **new code** may be an adapter to what a builder already runs. The smallest **new shared infrastructure** may be a pair of independently operated endpoints. We should measure both. The evidence below is a standards and source review, plus size calculations on local examples. No candidate network was benchmarked. [Trial 01](../exercises/first-signal/README.md) records subsequent local measurements for three candidates.

## One test for every option

A visitor knows a trusted peer key, a deployment context and a candidate route. Neither side shares an application database. Can the visitor learn one capability, send an expiring message and verify the response after it passes through another operator? Can the receiver distinguish a retry from a second request after restart? Who must remain online?

A stronger test starts with only a selected Frontier entity. That requires a trustworthy route from world identity to current authority. **None of the options below establishes that mapping by itself.** Discovery of network peers, discovery of advertised operations and proof of service ownership are three separate questions.

| Candidate | What a builder gets | Additional work for the test | Best fit |
| --- | --- | --- | --- |
| A2A | Agent Card, skills, messages and direct replies | Bind card to current authority and define portable packet authenticity, expiry and replay policy | Existing agent services |
| DIDComm v2 | Addressed messages, threading, timing, signed or encrypted packaging | Agree on DID resolution, service routing, disclosure scope and receiver policy | Closest full messaging alternative |
| Nostr | Independently verifiable events and relay queries | Agree on event semantics, relay bootstrap, context, time and reply checks | Public asynchronous distribution |
| XMTP | Stable inboxes, installations and encrypted conversations | Adopt the identity and messaging system, define capability and application semantics | Durable private mail |
| Waku / Logos Delivery | Peer transport, topic filtering and historical retrieval | Supply identity, addressing, authentication, correlation and expiry | Alternative message carrier |
| Keyspace | Access-controlled release of keys for encrypted data | Supply notification, recipient routing, replay policy and conversation isolation | Restricted content shared with a known group |
| Sui objects and events | Shared state and attributable on-chain changes | Define the object, package, transaction costs, retrieval, privacy and current controller checks | Authoritative service binding and commitments |
| Direct signed JWT | Registered identity, timing and message ID claims with portable signatures | Define peer keys, context, operations, reply rules, validation and durable replay state | Small synchronous baseline |

## What changes the choice

### A2A · Try the short path first

An [Agent Card](https://a2a-protocol.org/latest/topics/agent-discovery/) can be discovered at a well-known URL, through a catalog or by direct distribution. It describes skills and interfaces. The [specification](https://a2a-protocol.org/latest/specification/) allows signed cards and permits Send Message to return a Message directly. A task lifecycle is optional for this encounter.

**Trial.** give two existing A2A clients a card location and verify one direct response. Test whether the response remains independently verifiable when detached from the authenticated connection. A signed card alone does not sign every future response. If only a direct trusted web service is required, ordinary A2A may be sufficient. Avoid wrapping an entire A2A task inside a second task protocol.

### DIDComm · The closest substitute

The [DIDComm messaging specification](https://identity.foundation/didcomm-messaging/spec/) defines message IDs, types, participants, bodies, timing and threads. An initial message can start a thread with its ID. A continuation carries `thid`. A thread can contain many messages, so a single-final-reply policy must still be agreed. Its expiry expresses sender intent. A strict receiver cutoff and durable replay behavior need a shared rule.

Use a signed message for public origin verification. Authenticated encryption offers a different property where the recipient can verify the sender privately. [DID Core](https://www.w3.org/TR/did-core/) supplies verification methods and service descriptions. The chosen method determines how keys can be resolved or updated. No central DID registry is assumed here.

**Trial.** agree on one DID method, one signed packing mode and one request/reply pattern. Map the request ID to the initial thread, reverse sender and recipient on reply and enforce the original deadline. Use [Discover Features 2.0](https://didcomm.org/discover-features/2.0/). Send `queries` for a protocol family and return `disclose` with the matching protocol IDs and the question’s ID in `thid`. Agree on the mapping between advertised IDs and operations. Test an empty disclosure. The peer can choose what to reveal. A targeted query may expose less than listing everything. Compare independent library support and recovery after key change. If both builders can already do this, publish the constraints and vectors as a DIDComm profile and drop the JWT candidate.

### Nostr · Signed events and relays

[NIP-01](https://github.com/nostr-protocol/nips/blob/master/01.md) defines signed events, a content-derived event ID, recipient and event references, filters and relay behavior. An event ID can identify retries and an event reference can identify a question. A recipient tag is public metadata. [NIP-65](https://github.com/nostr-protocol/nips/blob/master/65.md) advertises preferred relays. A newcomer still needs a starting point.

[NIP-40](https://github.com/nostr-protocol/nips/blob/master/40.md) provides expiration hints. A receiver still needs a deadline check, and published content can outlive relay deletion. [NIP-78](https://github.com/nostr-protocol/nips/blob/master/78.md) explicitly discourages using its app-storage kinds for public cross-application interchange. Do not silently appropriate them. [NIP-90](https://github.com/nostr-protocol/nips/blob/master/90.md) defines job requests and results, useful for work marketplaces but opinionated for a greeting.

**Trial.** if public asynchronous discovery becomes essential, test dedicated experimental event semantics with two independent relays. Withhold the newest listing on one relay. A valid older event can still mislead a cold reader. Require a trusted freshness check before directing consequential actions. Adopting Nostr also means handling its Schnorr keys or a verified binding to them.

### XMTP · Start here if the inbox is the product

XMTP separates a stable [inbox identity](https://xmtp.org/protocol/identity/) from associated identities and installations. Its [MLS design](https://xmtp.org/protocol/overview/) brings encrypted conversation state. That can be a good trade when a Rider needs ongoing mail across devices. An inbox identity does not establish control of a game service.

**Trial.** measure fresh-device setup, supported signing identities, offline receipt, device removal and recovery. Verify the actual Sui integration path before making any compatibility claim. Avoid requiring inbox setup just to read a public greeting.

### Waku / Logos Delivery · Transport is a separate decision

The [delivery protocol guide](https://github.com/logos-co/logos-docs/blob/main/docs/messaging/concepts/understand-logos-delivery-protocols.md) separates Relay, Filter, Store and Light Push. A Light Push acknowledgment reports acceptance by a peer. Store can help a returning participant retrieve missed messages but offers no universal availability guarantee. Topic subscriptions can disclose interests.

**Trial.** forward unchanged signed bytes over a topic, disconnect the recipient, remove one storage peer and attempt recovery from another. Count peer acknowledgments, verified recipient replies and expired messages separately. Pick this path if direct endpoints are impractical and independent forwarding earns its operational cost.

### Keyspace and Armature · Reuse existing builder boundaries

[Keyspace](https://github.com/loash-industries/keyspace) combines Sui access control, Seal key release and encrypted storage. [Armature’s Move module](https://github.com/loash-industries/armature/blob/main/packages/composites/armature_vault/sources/keyspace/keyspace.move) checks read authority at release. That answers who may obtain decryption material. A receiver still needs a way to discover a message and distinguish a retry. A common reader group could expose unrelated customer conversations.

**Trial.** compare separate conversation Keyspaces with recipient envelopes using two senders and one desk. Record membership changes, storage availability, metadata and key-release dependencies. Revocation cannot recall a previously obtained key.

The [hauling design](https://github.com/loash-industries/armature/blob/main/packages/composites/hauling_agreements/README.md) is a useful counterexample to making freight universal. Its delivery path accepts the specified balances from any submitter and routes the reward according to the agreement. Our [alpha ledger](../src/accord.ts) requires the named worker to deposit. Both applications can exchange a reference without agreeing on who must physically transport an item. A reference conveys no spending authority.

The Pelusium sandbox description supplied by a builder motivates a similar storefront adapter. Its API, deployment, airlock behavior and Cycle 8 support were not independently verified. No dependency or interoperability claim follows.

### Sui · Put durable authority where it can be checked

A known object can anchor a controller and revision, as in the [standalone Beacon](localnet.md). [Sui events](https://docs.sui.io/develop/accessing-data/using-events) can be followed by polling or indexing. An event stream alone cannot tell a cold reader whether a later transfer was missed. Writing each message on chain adds a transaction, visible metadata and a retrieval obligation for the recipient.

**Trial.** compare one verified service binding plus off-chain messages against an all-on-chain greeting. Count mandatory writes, fees, endpoint assumptions and what stays public. [Sui personal messages](https://sdk.mystenlabs.com/sui/cryptography/keypairs) have their own signing and verification interface. A JOSE signature does not prove a Sui address or a Frontier capability. Never convert a service key into wallet authority by convention.

### Direct standards baseline · What can we remove?

If direct HTTPS and the server's certificate satisfy the trust requirement, a normal request plus response is the simplest control. It loses independent verification of forwarded bytes and does not identify an arbitrary client key. [HTTP Message Signatures](https://www.rfc-editor.org/rfc/rfc9421.html) can bind requests and responses to HTTP components, useful for a strictly web-based deployment. A signature over transport-specific components can complicate forwarding over a different carrier.

The proposed [JWS](https://www.rfc-editor.org/rfc/rfc7515.html) / [JWT](https://www.rfc-editor.org/rfc/rfc7519.html) experiment signs the message bytes once. It borrows issuer, audience, time and ID claims. [JWT best practices](https://www.rfc-editor.org/rfc/rfc8725.html) inform algorithm pinning, audience checks and explicit typing. [RFC 9864](https://www.rfc-editor.org/rfc/rfc9864.html) specifies the Ed25519 algorithm identifier. Test library support explicitly. The existing [Whisper implementation](../src/whisper.ts) uses that algorithm but has a different envelope and key directory.

The experiment still needs an authenticated contact, clock, replay store, route and local policy. If the requirement is confidential or offline mail from day one, reopen the DIDComm and XMTP choices before adding encryption or a relay protocol to this profile.

## Cost and evidence

For the [decoded example](../examples/first-signal.json), compact UTF-8 JSON in file key order with no whitespace produces the following estimated wire sizes. Count unpadded base64url header and claims, two dots and 86 characters for a 64-byte signature. Transport headers, key distribution, retries and TLS are excluded. These are encoding calculations, not observed network traffic.

| Exchange | Request | Reply | Round trips |
| --- | ---: | ---: | ---: |
| Capability question | 438 bytes | 502 bytes | 1 |
| Optional example echo | 451 bytes | 499 bytes | 1 |

The keys are public test values from [RFC 8032 §7.1](https://www.rfc-editor.org/rfc/rfc8032.html#section-7.1). IDs are deterministic examples. No private material is included. The profile does not require canonicalizing JSON before verification.

For each implementation record the number of mandatory services, accounts, libraries, configuration steps, bytes, writes, persistent records and operator interventions. Run from an empty client and a restarted one. Record missing features as missing. Do not assign a compatibility score from documentation alone.

**Decision rule.** Preserve one built-in discovery operation only if it replaces real setup work. If both implementers already share a verifiable card and channel, skip the handshake. If the only mismatch is service naming, publish a vocabulary and test fixtures instead of another protocol.
