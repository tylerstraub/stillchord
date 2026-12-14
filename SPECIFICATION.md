# STILLCHORD · First Signal 0.1 draft

14 December 2026 · Draft profile for review · Software candidate 0.2.0-alpha.1

**One question, one signed answer.** Given a trusted contact, ask which protocols a peer discloses. Verify its response on another machine using the original bytes. A response proves control of a key at signing. It conveys no authority to act, proof of delivery to a person or guarantee of future availability.

[Signed examples](exercises/interop/vectors.json) · [Run the checks](conformance/README.md) · [Earlier design alternatives](docs/first-signal.md)

## 1. Scope

This document specifies a narrow experimental profile of [DIDComm v2 signed messaging](https://identity.foundation/didcomm-messaging/spec/) and [Discover Features 2.0](https://didcomm.org/discover-features/2.0/). MUST denotes a condition for the stated check level. The mandatory example family below is a test namespace. Real-world identifiers, a production DID method and multi-version negotiation remain open. There is no currency, chain, agent framework, task model or executable command in discovery.

## 2. Contact

The caller MUST start with a trusted messaging public key, deployment realm and HTTPS route. A public desk may accept self-identified visitors. In that mode it MUST treat each claimed caller key as untrusted until signature verification and give it no privileges. A pinned desk MUST check its caller pin. Parties MUST reject equal sender and recipient keys and use dedicated Ed25519 identities. The realm is an opaque ASCII string matching the entire pattern `[a-z0-9][a-z0-9._-]{0,63}`.

For the interoperability fixture, map each raw 32-byte key to `did:example:` plus its 64 lowercase hex digits. The authentication method identifier appends `#key-1`. Resolve locally. The conformance interface supplies the raw keys as canonical unpadded base64url. Never fetch a key or contact a route named by an incoming packet.

## 3. Question and disclosure

The plaintext is a UTF-8 JSON object. The following complete shapes use substitution tokens. Replace A and B with the caller and desk DIDs, Q and R with fresh independent unpredictable 16-byte IDs encoded in canonical unpadded base64url, and the sample realm and seconds with local values. All shown fields are required. Additional fields, other query patterns and unsolicited disclosures are outside this draft and MUST be rejected by the fixture receiver.

```json
{"id":"Q","typ":"application/didcomm-plain+json","type":"https://didcomm.org/discover-features/2.0/queries","from":"A","to":["B"],"created_time":1800000000,"expires_time":1800000060,"realm":"example.test","body":{"queries":[{"feature-type":"protocol","match":"https://example.invalid/*"}]}}
```

```json
{"id":"R","typ":"application/didcomm-plain+json","type":"https://didcomm.org/discover-features/2.0/disclose","from":"B","to":["A"],"created_time":1800000000,"expires_time":1800000060,"realm":"example.test","thid":"Q","body":{"disclosures":[{"feature-type":"protocol","id":"https://example.invalid/echo/1.0"}]}}
```

For the mandatory test family a peer MUST support parsing the echo disclosure above and the empty alternative `{"disclosures":[]}`. An empty disclosure is a valid response. It says nothing about undisclosed services. Applications may agree separately on another family. The experimental public greeting is an [application example](demo/README.md) outside these fixtures.

## 4. Authentication

Use [general JWS JSON](https://www.rfc-editor.org/rfc/rfc7515#section-7.2.1) with exactly one signature. The complete envelope shape is

```json
{"payload":"P","signatures":[{"protected":"H","header":{"kid":"A#key-1"},"signature":"S"}]}
```

P encodes the plaintext. H encodes an object with exactly these members, in either order, with optional JSON whitespace `{"typ":"application/didcomm-signed+json","alg":"EdDSA"}`. S encodes the 64-byte Ed25519 signature over ASCII H, one dot, then P. Encode each segment separately in canonical unpadded base64url. Replace A with the actual sender DID. Preserve received segments for verification. Object member order is immaterial. Reject other fields, non-UTF-8, duplicate member names at every depth (including escaped equivalents), unsupported algorithms, unsigned plaintext and extra signatures. Limit the entire envelope to 4,096 bytes.

The unprotected key ID MUST match the expected method. Verify with that method's pinned key, then check the signed sender, single intended recipient, realm and operation. The SDK's unpack result alone is insufficient.

## 5. Correlation and time

Times MUST be nonnegative safe integers in Unix seconds. Enforce `created_time <= now < expires_time <= created_time + 300`. A disclosure MUST reverse the keys, keep the same realm, have its own distinct ID and use the particular pending request ID as `thid`. Its expiry MUST be no later than the original deadline. Check the request on the current connection even if another thread is also pending. Expiry grants no permission to act and triggers no transaction.

## 6. Durable admission

Before sending, persist the pending ID, identities, realm, operation and deadline. Validate the full packet before dispatch. Key receipt state by profile, realm, sender, recipient and ID. Serialize conflicting attempts. A desk MUST commit the request bytes and final answer together before responding. Concurrent retries wait or fail without redispatch. An interrupted uncommitted read-only operation may be retried. A caller MUST atomically record the reply and close its pending request. Allow only one final response. An identical retry may receive the original cached bytes while valid. Conflicting reuse MUST fail. Retain receipts through at least creation plus 300 seconds. Never intentionally reuse IDs.

On detected clock rollback or loss of admission state, suspend admission until a trusted clock and state have been recovered or a fresh authority generation invalidates outstanding messages. These rules bound local duplicate admission. They cannot guarantee exactly-once external effects or protect devices with independent stores from each other.

## 7. Authority

A fixed, independently supplied contact suffices for a single exchange. With mutable authority, the adapter MUST authenticate the current generation before initiating and recheck it before accepting. Change the realm on every handover including a return to an earlier key. Missing, stale or ambiguous evidence MUST suspend new acceptance. Search results supply candidates only. The [Localnet example](exercises/lights/README.md) relies on an honest full node. It cannot establish ownership in Frontier.

## 8. Transport and outages

POST one envelope to the exact pinned HTTPS route with Content-Type and Accept both `application/didcomm-signed+json`. Require a 200 reply of that type. For these fixtures require the literal lowercase media type without parameters. Limit each request and response body to 4,096 bytes before parsing. Do not follow redirects. Authenticate the endpoint before disclosing a message. A missing or invalid answer leaves the outcome unknown. A caller may retry the original bytes within the deadline after confirming the same authority. After expiry, issue a new request under a fresh ID. Operators can read the plaintext. Do not send confidential content.

## 9. Reporting results

Report the level exercised. **Codec** checks one packet, signed scope, time and correlation against supplied context. **Exchange** adds HTTPS, pending and replay state, restart and failure handling. **Authority adapter** adds fresh resolution during handover and outage. Passing the [codec runner](conformance/README.md) alone makes no claim about these higher levels. Implementers should report unsupported cases and independent dependencies. The two signed disclosures in the vectors are alternative answers to the same query, each tested with fresh pending state.
