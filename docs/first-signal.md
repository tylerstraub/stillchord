# STILLCHORD 002 · First Signal

**Discussion draft · 14 December 2026 · No deployed protocol or reserved identifiers**

Can two independently written clients learn what the other supports and exchange one verifiable reply while the founding team is offline?

For implementation, use the [current DIDComm draft](../SPECIFICATION.md). This document preserves the design alternatives, including the compact JWT comparison.

**Proposed decision.** Ask one question, “What do you support?” Try [DIDComm Discover Features](https://didcomm.org/discover-features/2.0/) first. Compare it with the compact `hello` example below. Let builders define everything their applications can do after that. If existing clients can already exchange the question reliably, publish only the conventions and tests they need.

[Comparative research](protocol-comparison.md) · [Decoded examples](../examples/first-signal.json) · [Charter](principles.md)

**[Trial 01 results](../exercises/first-signal/README.md)** · Two local implementations exchanged signed DIDComm and compact JWT messages. Start with Discover Features for the next independent integration. Keep the compact profile as a size comparison.

[Trial 02](../exercises/interop/README.md) adds a [DIDComm profile](../exercises/interop/profile.md) and [signed examples](../exercises/interop/vectors.json). [Trial 03](../exercises/cost/README.md) measures optional binding costs.

## One encounter

A Rider selects a service. Their software obtains a contact reference from a source they trust. The contact contains a peer key, a deployment context and a route. The software knows nothing about the other builder's API.

| Sender | Signed request or reply | Meaning |
| --- | --- | --- |
| Visitor | `hello` | What operations do you advertise here? |
| Service | `["example.echo"]` in reply to that request | I support this demonstration operation. |
| Visitor | `example.echo` with the text `hello` | Please return this text. |
| Service | `hello` in reply to the second request | The same key answered the intended request. |

The first round trip is the minimum useful proof. The second tests whether a builder can add an operation without editing the core. A client can stop after discovery, or skip it when it already knows an operation.

A future market might advertise a builder-defined operation that returns an Armature agreement reference. Only a separate application could inspect the referenced contract, obtain consent and submit a transaction. Another builder could use the identical exchange for a survey, a public greeting or a request for directions.

## What the handshake proves

A valid reply connects a fresh question to the holder of a specific signing key. It proves neither that a desk owns an Assembly nor that an advertised operation is honest, available or authorized.

**Finding a peer and learning its capabilities are separate.** Start with an independently supplied contact. A direct handoff or an authenticated operator record can work for the experiment. An index may suggest candidates. If the only source of both address and key is an untrusted listing, label the peer unknown. Never promote a self-signature into proof of identity. Never contact an arbitrary URL taken from notice text.

For a Frontier trial, require an independently verifiable mapping from the selected world and entity to the current operator, key and binding generation. Change the context or key when control changes. Reject ambiguous successors. This mapping remains open. Today's standalone Beacon authenticates its own controller and has no First Signal key or route field.

## Proposed experimental profile

This is a buildable comparison target, open to replacement. Keep the [alpha notice](notice-profile.md) unchanged. Use ordinary libraries for [compact JWS](https://www.rfc-editor.org/rfc/rfc7515.html#section-3.1) and [JWT](https://www.rfc-editor.org/rfc/rfc7519.html#section-4.1). No new signature algorithm, global directory, Move package or per-message transaction is proposed.

One packet is a signed JWT, never an access token. Its entire protected header is `{"alg":"Ed25519","typ":"stillchord-fs0+jwt"}`. This private draft type separates the experiment from other uses of the same library. Pin the [fully specified algorithm](https://www.rfc-editor.org/rfc/rfc9864.html) and use dedicated messaging keys. Do not ask a wallet to sign an opaque packet.

| Claim | Rule |
| --- | --- |
| `iss`, `aud` | Sender and single recipient. Each is the canonical unpadded base64url encoding of a raw 32-byte Ed25519 public key. Distinct keys. |
| `iat`, `exp` | Integer Unix **seconds** in the safe JSON integer range. Require 0 ≤ issued ≤ now < expiry and a lifetime of at most 300 seconds. The alpha notice uses milliseconds. |
| `jti` | Sender-generated, unpredictable 16-byte identifier in canonical unpadded base64url. Fresh for each new message, including replies. |
| `realm` | Opaque context pinned in the contact reference. Use a distinct value per deployment and authority generation. Never infer it from a display name. |
| `op` | `hello` or a namespaced operation agreed by the applications. A reply repeats it. |
| `body` | For `hello`, request with JSON null and reply with a list of zero to 16 distinct namespaced operations. For other operations, use the agreed JSON value. |
| `reply_to` | Absent on a request. On a reply, the exact request `jti`. Only one final reply is supported. |

Use ASCII `[a-z0-9][a-z0-9._-]{0,63}` for the full realm and each operation name. Namespaced operations require at least two nonempty dot-separated components. Use a builder-controlled namespace and version for real extensions. The examples are fictional. Include exactly the listed claims applicable to the message.

### Why eight request fields?

Five standard claims say who is talking to whom, when the question is valid and which message this is. Three private claims distinguish the deployment, operation and content. A reply adds one reference. Keeping the reference inside the signature lets a recipient check a reply outside the original connection. A discovery-only alternative could drop the operation and request body, at the cost of carrying no other requests. If both sides already share a trusted service description, skip discovery entirely.

### Admission and retry

1. Bound the compact packet to 4096 bytes. Require three nonempty canonical base64url segments, strict UTF-8 JSON objects for header and claims, unique member names at every depth and the exact profile. Reject malformed input before dispatch. Never fetch verification material from the packet.
2. Treat `iss` as an untrusted candidate key. Verify the signature over the received compact signing input, without reserializing. Check the pinned local recipient, realm, time window and peer policy before accepting. A public responder may accept a first question from an unknown key under local rate limits. Grant it no privileges. Reject unsupported operations without invoking an application.
3. For a reply, require a live pending request, reversed keys, identical realm and operation, matching request ID and expiry no later than the original deadline. For direct HTTP, require the reference to match the particular request on that connection, even when multiple questions are pending. Check the peer binding again. Unsolicited, late or second replies cannot trigger work.
4. In one durable transaction, record admission under `(realm, iss, aud, jti)` with the exact signed packet bytes and close the matching pending request if applicable. Suppress identical retries and reject conflicting reuse. Record pending requests before sending. A responder may return a cached identical reply without executing again. Never turn a reply into a new request.
5. Retain replay records through at least the original `iat + 300` seconds. After eviction, reuse under a new timestamp may be undetectable. Stop accepting on clock regression or loss of replay state until safe recovery. A sender must never reuse an ID. These checks bound local duplicate admission. They cannot ensure exactly-once external effects across independent devices. Use only read-only operations in this trial.

### One route for the first trial

Use a participant-operated HTTPS endpoint from the contact reference. POST one compact packet as `application/jwt`. Return HTTP 200 with one signed reply of the same media type. Do not follow redirects. Other statuses, disconnection or timeout yield no verified answer. Retry the identical request within its window. A status code alone has no protocol meaning.

This baseline needs an online responder. A second test may forward the same signed bytes through an independently operated intermediary. No discovery company, shared inbox, DNS domain owned by the project or mandatory AI provider is involved. Transport operators can observe traffic. Signatures provide no confidentiality. Use public synthetic content only. Offline delivery, encryption, key recovery, automatic arrival and global search remain separate design questions.

## What stays outside the core

| Existing work | Role under this proposal |
| --- | --- |
| Beacon and Terminal 59 | Public notice and human-facing discovery experiments. A future adapter could supply a verified contact. |
| Whisper and Keyspace | Candidate privacy mechanisms. First Signal has no mandatory key-release service. |
| Accord and Armature | Applications define collateral, obligations, evidence, payment and recovery. |
| Chorus | An application that may request work. Its leases and verification belong to the work board. |

The [charter](principles.md) still applies in full. Principles 6–8 govern any application that delegates authority or commits assets. The handshake grants neither. Keep the [existing roadmap](../ROADMAP.md) as the broader independence test. First Signal is a proposed smaller experiment within its first milestone.

## Acceptance and stopping rule

Give two builders only this document, public test vectors and independently authenticated contact references. Use different libraries and isolated stores. No shared application code, founder services or AI account. Swap roles and compare results.

- Test the four messages above, an empty operation list and an unknown extension. The core must need no code change to carry the extension.
- Alter one signed byte. Try the wrong audience, substituted peer, different realm, premature and exact-expiry packets, duplicate JSON keys and a reply linked to the wrong question. Expect zero dispatches for invalid input.
- Lose a response, restart a reader and replay. Inject conflicting signed content under one ID. Check one admission, no second effect and no fallback to an expired capability.
- Remove any optional directory. Replace the endpoint using an independently authenticated contact update. A missing route must produce uncertainty. A different key needs fresh independent evidence.
- Run the same cases against both candidates in the [comparison](protocol-comparison.md), starting with DIDComm. Record dependencies, bytes, requests, persistent state and author effort. Prefer the existing protocol if it meets the same tests with equal or less integration work.

The [examples](../examples/first-signal.json) are decoded illustrations. They contain no signatures. Trial 01 signs fresh messages at runtime. Reusable DIDComm vectors are available from Trial 02. Independently operated transport and measured adoption costs remain open. No claim of compatibility with A2A, DIDComm, Nostr, Sui wallets or Frontier follows from this draft.
