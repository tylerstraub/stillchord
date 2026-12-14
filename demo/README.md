# Trial 05 · Player Mail

A fictional arrival triggers a pull for a public greeting. The browser plays both roles with fresh Ed25519 keys. No game client, wallet, chain, external message service or private inbox is involved. Reloading discards the keys.

The [draft](../SPECIFICATION.md) defines the echo fixture. This separate application discloses `https://example.invalid/greeting/1.0` instead. The visitor requests its `/read` operation with an empty object. The operator returns a correlated `/message` containing a heading, text and service descriptions. All four packets use the same signed envelope. There is no order, payment, authentication of a game operator or proof of human receipt.

## Explore the exchange

Open **First-Signal.html** beside **Terminal-59.html** in the offline review packet, or run `npm run export` after [installation](../docs/development.md). Use a current browser that supports Ed25519 in Web Crypto.

1. Choose a fictional station. Compare the greeting and service labels between **Rider** and **Agent**.
2. Open **Builder** and select each of the four signed packets. Expand the envelope to inspect the original JWS.
3. Try expiry at the exact cutoff, an edit after signing, a local replacement key in transit or a simulated disconnect. The Rider and Agent lose the unverified contents. Builder can inspect the rejected bytes. Start a new exchange to recover.

The snapshot records verification at receipt. This single-tab illustration uses a separate greeting schema and selected codec checks. It has no HTTPS transport, durable replay protection, live authority lookup or external delivery. The tab controls both keys, recipients and routes. Neither a game operator nor a station is authenticated.

[Browser checks](../test/mail.mjs) verify all four signatures independently in Node, compare the three views, exercise all four failures and recovery, and test the exported site offline and under a simulated Pages subpath at widths from 320 to 1,280 pixels.
