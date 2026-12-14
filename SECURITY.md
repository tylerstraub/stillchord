# Security and trust boundaries

STILLCHORD is an experimental prototype. Use fictional inputs and disposable local keys only. There is no audited production release, supported live wallet or real settlement service.

## Report a concern privately

Use **Security → Report a vulnerability** on the repository when available. If the option is absent, open an issue asking for a private reporting channel and omit technical details. Do not post a sensitive report, keys, personal information or private messages in a public issue.

In private, identify the version, affected component, expected guarantee and observed result. Use a minimal synthetic reproduction. Never include recovery phrases, live credentials or other people's data. There is no guaranteed response time.

## What each component assumes

| Component | Boundary |
| --- | --- |
| Player Mail | Both endpoints and all keys are simulated in one browser tab. A checked signature authenticates those local bytes. No game identity, confidentiality, persistent inbox or delivery receipt is provided. |
| Discovery | Fixture keys and routes are supplied. The Localnet adapter trusts a current full node and a pinned contact. A stale source can conceal a handover. Recheck authorization at execution. |
| External SDK | Only experimental signed packing and unpacking are tested with the pinned WASM dependency. Application checks remain necessary. Use disposable inputs only. |
| Terminal 59 | The portable demo embeds fictional snapshots. Saved and read flags use browser storage shared by the site origin. The hosted page is public. Never enter private information. |
| Beacon | A pinned package, object and network identify one bulletin. Its controller can publish misleading text. A reader must independently establish service identity, freshness and any authority to act. |
| Whisper | Tests use real cryptographic operations with a simulated key directory. The CLI trusts role labels on one OS account. Metadata remains observable. Revoking access cannot remove plaintext or keys already obtained. |
| Chorus | The board trusts a single registry, monotonic clock, verifier and serialized store. A lease fences writes in that store. It cannot reverse work already performed elsewhere. |
| Accord | The local warehouse and escrow share a transaction. A real deployment would need independently reviewed asset and deposit adapters. Deadlines block late actions. Refunds require an available caller. |

## Running tests

The [offline suite](docs/viability.md) uses temporary files, headless Chrome and loopback listeners. Inspect changes before executing code from an untrusted source. The [Localnet procedure](docs/localnet.md) separately uses Linux namespace privileges and a temporary genesis. Avoid running privileged scripts from unreviewed pull requests. CI does not invoke Sui or run deployments. Publishing the demo requires a separate manual workflow.
