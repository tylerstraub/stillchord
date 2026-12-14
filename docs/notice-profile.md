# Decoded public notice · 0.1 draft

This profile describes decoded values from a trusted adapter. JSON is a test interchange format. Unknown fields are rejected. Transport framing, duplicate JSON member detection, canonical signing bytes and authorizing the source are separate concerns. A claimed controller in an untrusted message is insufficient.

Each observation has a scope (network, tenant, assembly), a controller, a nonnegative integer UTC clock in milliseconds and a record or explicit null. Null means authoritative absence. Reject a missing record without retiring anything. An unavailable source must fail the lookup. Never report a prior record as current after failure.

The record contains exactly the keys in [the fixture](../examples/market-notice.json).

- Protocol and kind match `stillchord/0.1-draft` and `market.notice` exactly.
- Network, tenant, assembly, publisher and each service ID are case sensitive. Each contains 1–128 ASCII letters, digits, dots, underscores, colons or hyphens. Match scope and controller exactly.
- Revision and both times are integers in [0, 9007199254740991]. Exclude booleans. Revision is positive and issuance precedes expiry.
- Language matches the entire ASCII pattern `[a-z]{2,3}(-[a-zA-Z0-9]{1,8})*`. Title and body are nonblank under ECMAScript trim semantics. Reject Unicode Cc, Cs and Bidi_Control characters. Limits are 120 and 1024 UTF-8 bytes respectively.
- Services form an ordered list of at most 16 distinct IDs. Preserve order. Only `market.buy_orders` and `freight.inquiries` reach either service list. Unknown IDs still participate in content comparisons.

For each scope, remember the highest structurally valid, controller-matched revision **before testing the display window**. Even a newer expired notice supersedes an older unexpired one. Reject lower numbers and conflicting content at the same number. Compare all decoded fields, ignoring object key order. Retire the observed revision on authoritative absence. Only a higher revision can replace it. Display when issued ≤ now < expiry and alert only on the first display of that revision. Neither reading nor alerting grants authority. Revisions in different scopes are incomparable.

The conformance corpus uses JSON integers written as decimal digits and unambiguous keys. For return shapes and clock overrides see [the reader exercise](review.md).

## Listener · 14 December 2026

A fresh Terra implementer used the original review guide, proposal and two JSON files to write a [Python reader](../exercises/listener/reader.py) without the TypeScript code. It passed ten published cases but disagreed on nine of 41 expanded observations. The initial prose left control characters, bidirectional controls, blank text, service syntax, extra fields, numeric range, language syntax and supersession by an expired revision underspecified. The reader accepted a longer-lived old listing after seeing an expired new one.

The author received the clarified profile above without the comparison suite. [Rechecking both outputs](../exercises/listener/compare.mjs) found zero disagreements on the 41 observations. This is an internal second implementation by another model context, not independent third-party certification. A separate TypeScript test first reproduced a cold outstanding read returning after a confirmed withdrawal. The reader now invalidates those in-flight lookups. It still cannot retire an unseen revision arriving in a new request without a trusted source.

Run `npm run listener` with Python 3 after npm installation. The isolated Sui run on the same date also passed six Move tests, publication, two controller changes, stale and former-writer rejection, unsigned reads, expiry and withdrawal. The disposable chain and keys were removed.
