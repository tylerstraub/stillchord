# Trial 02 · Independent DIDComm implementation

**Result · 14 December 2026.** A Python peer and [didcomm-node 0.4.1](https://www.npmjs.com/package/didcomm-node/v/0.4.1), the external [Rust/WASM implementation](https://github.com/sicpa-dlab/didcomm-rust/tree/main/wasm), exchanged signed discovery and echo messages in both directions. Keep [Discover Features](https://didcomm.org/discover-features/2.0/) for further testing. The experiment requires no new message type for discovery.

The exchange suite also terminates a process before commit, races three retries, injects a clock rollback and removes the state file. Each desk committed one answer and reused its exact bytes. Recovery requires the original database and a clock at least as recent as the last committed admission. The checks cannot detect a silently restored old database snapshot.

## What changed between attempts

Six fresh Terra contexts participated in separate directories under one coordinator. Two builders received only the published proposal and Trial 01 writeup, a process interface and their respective library choices. Their first exchange failed. The Python caller protected `kid` and omitted both media type markers. The SDK rejected its envelope as malformed. This combined failure does not isolate a single cause. A separate reviewer identified missing identity syntax, serialization, plaintext, HTTP and admission rules.

Two fresh builders received the [short profile](profile.md) and the same interface without access to project source in their instructions. They exchanged full and empty disclosures without a project SDK. The [captured signed packets](vectors.json) use discarded disposable identities. Treat the two answers as alternatives in independent runs at the fixture clock. A final reviewer tested which checks the library performs itself. These were supervised exercises on one host. Outside builder adoption and independent operations remain open.

## Reproduce

Use the [Trial 01 prerequisites](../first-signal/README.md) and install the pinned WASM dependency only in this exercise. This historical release is an experimental compatibility target. No production dependency or assurance of active maintenance is implied.

```sh
npm ci --prefix exercises/interop --ignore-scripts --no-audit --no-fund
npm run interop
```

The [vector check](check.mjs) verifies the captured exchange and demonstrates what a signature alone leaves unchecked. The [adapter](codec.mjs) supplies a pinned local DID document, secret resolver, signed packing and verified unpacking. The replay replaces Node's DIDComm signing and verification in the [existing harness](../first-signal/trial.py). It retains application admission, SQLite and HTTPS. The original signer injects the malformed duplicate-name fixture. The fresh builders’ disposable programs are not required to replay the packets.

| Check | Observation |
| --- | --- |
| Discovery request / full reply / empty reply | 938 / 993 / 903 bytes, body only |
| SDK verification alone | Verifies the signature. Repeated, expired, differently addressed and differently scoped signed messages unpack. Plaintext can unpack without signed metadata. |
| With receiver rules | 19 rejected cases in each direction, including mismatched pending requests. Identical retries reuse the stored answer after restart. Both replacement routes worked. |
| Remaining integration work | Trusted keys and routes, a realm convention, resolver, clock, size and shape checks, pending state and durable replay records. |

The tests use fixed clocks, synthetic identifiers and a shared HTTPS harness. They cover no encryption or permission to act. A pinned Sui object could supply a messaging public key through a separate resolver. A Sui address alone does not supply that key or prove which Frontier entity it represents. The next trial measures binding costs.
