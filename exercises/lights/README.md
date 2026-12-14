# Trial 04 · Lights Out

**What a new visitor needs.** An independently authenticated chain identifier, package ID and shared object ID, plus a trusted current full node and a compatible client. No search result supplies authority. This test assumes an honest node. A stale or malicious node can give a cold reader the wrong history.

The [test-only Move object](contact.move) binds its controller and generation to a messaging key, loopback port and TLS certificate digest. Only its controller can replace the binding at the expected generation. Each replacement advances the generation, including a return to an earlier key. The [reader](resolve.mjs) checks the chain, object, shared ownership and Move type before deriving the signed realm from the chain, package, object, controller and generation. The HTTPS client checks the exact certificate digest before sending any body. This is a local experiment with a fixed loopback host.

## Run

With authorization for temporary local deployment and signing, follow the [Localnet prerequisites](../../docs/localnet.md) and install the [Trial 02 SDK](../interop/README.md). From the repository root run `npm run build` and `scripts/localnet.sh --lights`. The launcher uses a fresh genesis with no external interface. The extra module exists only in the temporary package. The [harness](trial.py) uses separate endpoint processes, TLS identities, message keys and SQLite stores. Node callers use the external SDK. Python desks verify public questions from previously unknown keys.

| Interruption | Required observation |
| --- | --- |
| Search advertises the other desk at generation 999 | Verify the trusted object and reach the original desk. |
| Stop the project listing process | Existing and newly initialized callers complete signed discovery. |
| Try the wrong controller, stale generation, short key, short certificate hash or port zero | The CLI rejects each call with its expected Move abort. No claim that a failed transaction was submitted. |
| Select an unavailable successor | Connection fails. The prior answer remains unusable. Selection alone proves neither consent nor possession of a key. |
| Transfer A to B with a reply in flight | Reject the old answer and the retired route. B can answer. |
| Transfer B back to A | The returning key cannot revive generation zero, even on the original endpoint. |
| Stop both desks and pause the only Localnet node | A cached answer cannot be consumed. A new question cannot be issued. |
| Resume the node and restart a desk | An identical retry retrieves the byte-identical response. The caller admits it once, rejects another reply at its exact expiry and a fresh caller joins. |

The [separate sponsorship control](../cost/README.md) checks refund submission by a replacement sponsor and by a funded stranger. The discovery run has no sponsor dependency after setup. Its simulated clock makes the exact cutoff reproducible.

## Limits

The harness controls the outage schedule and initial trust handoff. All actors share one machine and OS identity. The Sui node, independent contact distribution and the responder remain availability dependencies. No live Frontier object, domain, discovery network or independently administered machine participated. Rechecking authority before accepting a reply reduces staleness. It cannot make an off-chain read atomic with a later transfer. Consequential actions need their own current authorization at execution. This trial does not satisfy the charter’s complete founder-offline settlement exercise.
