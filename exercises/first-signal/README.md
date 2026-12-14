# First Signal · Interoperability Trial 01

14 December 2026 · [Proposal 002](../../docs/first-signal.md) · [Comparison](../../docs/protocol-comparison.md)

**Keep the question. Defer the new wire format.** Two local peers used [DIDComm Discover Features](https://didcomm.org/discover-features/2.0/) to ask what the other supported. Both could check the signed answer after the HTTPS session ended. A compact alternative saved 991 bytes on discovery. That saving alone gives us little reason to ask builders to implement a new message type.

## Reproduce

After the [normal install](../../docs/development.md), run from the project root with Python 3 and [cryptography](https://cryptography.io/en/latest/) available. Tested with Node 22.22.1, jose 6.3.1, Python 3.14 and cryptography 46.0.5. This optional experiment runs separately from the alpha verification suite.

```sh
npm run first-signal
```

The [driver](trial.py) generates temporary identities, a TLS certificate and separate working directories. It binds only to loopback, injects a fixed message clock, and removes the trial state on exit. No Sui transactions, external accounts, model calls or directory. The [Python peer](peer.py) uses cryptography and the standard library. The [Node peer](peer.mjs) uses jose and Node's built-in crypto and SQLite. Each process handles one command and exits. Only the test driver knows both peers' configuration. This is one author's two implementations on one machine. Both use the same HTTP harness. Neither is a third-party protocol SDK.

## Measurements

Both directions produced the same body sizes. Each pair lists request and response bytes. The A2A discovery GET has an empty request body. The card includes a five-digit loopback port. Totals exclude HTTP headers, TLS, initial key exchange and retries. These fixtures do not establish a minimum size for any standard.

| Path | Discovery | Echo | Two round trips | Portable message signatures |
| --- | ---: | ---: | ---: | --- |
| DIDComm signed JSON | 938 + 993 | 845 + 885 | 3,661 | Yes |
| Compact signed JWT | 438 + 502 | 451 + 499 | 1,890 | Yes |
| A2A card and direct message | 0 + 349 | 110 + 111 | 570 | No, in this configuration |

- **DIDComm** uses [signed JWS JSON](https://identity.foundation/didcomm-messaging/spec/) with EdDSA over Ed25519, one `queries` message and a `disclose` response linked by `thid`. Only the fictional `https://example.invalid/*` family is queried. The peer discloses zero or one protocol. Echo uses its own application type. Fixture `did:example` identifiers contain hexadecimal keys. The driver pins keys in advance. There is no DID resolver. The private `realm` field separates authority generations.
- **JWT** follows the [compact example](../../examples/first-signal.json) with freshly generated keys and IDs. Both signed paths enforce the same receiver policy. They support only the trial operations. The hex identifiers, repeated URLs and JWS packaging contribute to the DIDComm size difference.
- **A2A** uses the [1.0 HTTP+JSON binding](https://a2a-protocol.org/latest/specification/) for an Agent Card and a direct text echo. No task, signed card, message extension or replay database. A repeated request produced a fresh answer. Editing a detached response changed what the reader displayed. HTTPS authenticated the original connection. This control illustrates which guarantees this particular integration leaves to its caller.

## What broke

With two live questions, the first reader accepted the second question's genuine answer on the first connection. Checking for *any* pending request was insufficient. Both peers now compare the signed reference with the expected request before consuming pending state. The regression sends an empty disclosure in place of a full one, rejects it and then delivers both correctly.

Each signed path in each direction rejected 19 invalid deliveries, **76 checks** in total. Cases include changed content or signature, substituted key, wrong recipient or realm, future issuance, exact expiry, excessive lifetime, duplicate fields, oversized input, unsupported operation, conflicting identifier, wrong question and extended reply deadline. Faults enter the peer directly. Successful exchanges and lost-response retries traverse HTTPS.

A receiver commits admission and its response in one SQLite transaction. A repeated request returned the identical cached reply after restart. The caller suppressed a repeated answer. In both directions the DIDComm endpoint then went offline. The old connection failed. A new port supplied by the driver recovered the cached answer with the same pinned peer. No automatic discovery or ownership transfer occurred.

## Smallest next step

Give a third-party DIDComm implementation the fixture conventions, a trusted contact and a single discovery query. Check whether it preserves the signed context, accepts the packing mode and can answer without project code. Measure setup work before adopting a profile.

The trial leaves entity-to-key binding, independent routing, recovery from lost state or clock rollback, replay record pruning, confidentiality, arbitrary extensions and external effects open. Keys and stores are isolated by convention under one OS user. The test driver controls both sides and can inject faults. No production service, independent operator, full standards conformance or Frontier integration is claimed.
