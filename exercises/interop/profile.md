# Trial 02 · One signed discovery exchange

Experimental fixture for two builders. No project SDK required. Use [DIDComm signed messages](https://identity.foundation/didcomm-messaging/spec/) and [Discover Features 2.0](https://didcomm.org/discover-features/2.0/). Only the fictional echo family is in scope. No real wallets, permissions, or private content.

Each side receives its own disposable Ed25519 key, the other side’s pinned 32-byte public key and the same trusted realm. For this fixture only, a DID is `did:example:` followed by all 64 lowercase hexadecimal digits of the public key. The authentication method is that DID plus `#key-1`. Use a local resolver mapping those two DIDs to the corresponding Ed25519 verification methods. Never resolve arbitrary packet input. These names have no public resolution or Frontier authority.

Use general JWS JSON with exactly one signature. The outer object contains `payload` and `signatures`. Each signature contains `protected`, `header` and `signature`. Protect exactly `{"typ":"application/didcomm-signed+json","alg":"EdDSA"}`. Put only `kid` in the unprotected header and compare it to the pinned sender method. Require that same sender in the signed plaintext. Encode protected JSON, plaintext and signature individually in unpadded base64url. Sign the ASCII protected segment, dot and payload segment as received. Field order is immaterial.

Replace A and B below with full DIDs and Q and R with independently random 16-byte IDs in unpadded base64url. Both plaintexts include the private top-level `realm`. Times are integer Unix seconds. Use the provided test clock and realm.

```json
{"id":"Q","typ":"application/didcomm-plain+json","type":"https://didcomm.org/discover-features/2.0/queries","from":"A","to":["B"],"created_time":1800000000,"expires_time":1800000060,"realm":"example.test","body":{"queries":[{"feature-type":"protocol","match":"https://example.invalid/*"}]}}
```

```json
{"id":"R","typ":"application/didcomm-plain+json","type":"https://didcomm.org/discover-features/2.0/disclose","from":"B","to":["A"],"created_time":1800000000,"expires_time":1800000060,"realm":"example.test","thid":"Q","body":{"disclosures":[{"feature-type":"protocol","id":"https://example.invalid/echo/1.0"}]}}
```

An empty answer uses `{"disclosures":[]}`. No additional fields in this fixture. Reject duplicate JSON names, invalid signatures, swapped identities, unsupported queries, different realm or messages outside `0 <= created_time <= now < expires_time <= created_time + 300`. Check the particular pending request ID and original deadline before consuming a reply. Reject a reply whose own expiry exceeds the original deadline even if received immediately. Never infer authorization from a disclosure.

For HTTP, POST the exact JWS JSON bytes to the pinned HTTPS route with Content-Type and Accept both `application/didcomm-signed+json`. Require 200 and that response media type. No redirects. Limit each body to 4,096 bytes. A missing answer leaves the outcome unknown. Retry identical bytes before expiry. A durable receiver keys admission by profile, realm, sender, recipient and message ID. Atomically store exact bytes and response, reuse that response on identical retries and reject conflicting reuse. Keep entries through creation plus 300 seconds. Persist pending state before sending and close it once. Stop on clock rollback or lost state until safe recovery. The codec-only task tests packing and validation separately from transport and persistence.
