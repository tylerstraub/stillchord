# Proof of viability · local review candidate

14 December 2026 · [Exercise index](../exercises/README.md) · [Proposal](proposal.md)

**Ready for a builder design review.** A crew can discover a service, negotiate an order and complete or recover it in one trusted local simulator. The evidence covers local feasibility. Decentralized enforcement, production confidentiality and live Frontier compatibility remain unproven.

| Gate | Failure or challenge | Evidence after correction |
| --- | --- | --- |
| Discovery | An expired revision could leave an older listing visible. A cold read could outlive withdrawal. | [Listener](notice-profile.md) went from nine disagreements to zero over 41 observations. Two implementations, one internal exercise. [Last Light](../exercises/last-light/README.md) replays handover. |
| Authority and leases | Missed replies, crashes, competing claims, detached service and returning controller. Mixed bindings and blank successor accepted by early board. | [False Dawn](../exercises/false-dawn/README.md) replays 54 calls plus process faults. [Blackout](../exercises/blackout/README.md) verifies all 29 actions, five epochs and three completion receipts. |
| Confidentiality | Two independent quotes during an outage. A changed message could be mistaken for delivered history. | [Whisper](../exercises/relay/README.md) pins the encrypted packet. Wrong keys, old generations, forged scope, concurrent replay, corrupt mail, missing parent and exact expiry are checked. |
| Agreements | Concurrent acceptance, a killed writer, repeated deposits and deadline races. Early randomized tests missed expiry. | [Accord](../test/accord.test.ts) checks 20,000 seeded steps plus explicit cutoffs, asset checks, conservation and receipt reuse. Separate [process tests](../exercises/relay/accord.mjs) confirm rollback and one winner. |
| Integration | Ambiguous quote, misleading version failure, lost verifier and a worker unable to recover held funds. | [Voyage and Reprise](../exercises/relay/README.md) cover paid and refunded paths. A fresh worker resolved the stranded hold in three calls after the interface change. |
| Chain | Control transfer, stale revision requests and timing. | [Localnet](localnet.md) runs six Beacon and five test-only Accord checks. The browser observes the signed bulletin handover through a read-only feed. |

The supervised trials used 14 fresh Terra contexts including the independent reader and recovery handoff. Last Light and False Dawn predate these waves. Hosted agents chose actions within role and call budgets. The coordinator controlled time, outages, follow-up prompts and fixes. Replays run code against recorded actions or synthetic reconstructions. No model weights were changed. These observations do not estimate a success probability.

## What expires automatically

A stale lease gives no authority at its cutoff. A replacement can claim without first finding the missing worker. An overdue agreement cannot pay even if nobody has run cleanup. A later transaction must still refund it. There is no guaranteed time to recovery while the chain or every participant is unavailable. A repeated request can recover an existing outcome by reading committed state. Exactly one durable outcome in the simulated store says nothing about external side effects performed before commit.

## Reproduce locally

Use Node 22.22.1, npm, Python 3 and Chrome on Linux. SQLite is experimental in this runtime. Start from an empty directory containing the source export. A populated npm cache permits adding `--offline` to installation.

```sh
npm ci --ignore-scripts --no-audit --no-fund
npm run verify
python3 scripts/packet.py
```

The suite includes 33 Node tests, both readers, the earlier exercises, the new fault trials and the portable browser. The review packet with the license is generated under build. With explicit local signing authorization and the [pinned prerequisites](localnet.md), run `scripts/localnet.sh` and `npm run test:live` separately. Never use an existing wallet. From clean Git main, export a source snapshot with `git archive --format=zip --mtime="$(git show -s --format=%cI HEAD)" --prefix=stillchord/ -o build/STILLCHORD-source.zip HEAD^{tree}`. The snapshot excludes workspace instructions, history, credentials, dependencies, local databases and build outputs.

## External gates

1. Establish a world, tenant, package, controller and continuity witness across Section separation, sale, merger and reset. Keep manual selection until a supported arrival source exists.
2. Exchange adversarial fixtures and signed state with an external reader. Confirm service names, versioning, directory governance and revocation behavior against actual builder APIs.
3. Decide between conversation Keyspaces and individual envelopes. Review authentication, recipient discovery, key compromise, metadata leakage, retention and denial of service independently.
4. Require an atomic storage extension and real delegation semantics before any economic use. Specify recovery incentives, dispute policy, network outages and audits. Keep subjective work outside automatic settlement.
5. Obtain separate approval for any shared deployment or public-network signing. This candidate includes no live Frontier connection.

<details>
<summary>Original acceptance criteria and exercise limits</summary>

A local demonstration must exercise the real boundary being claimed. Keep the original failure, narrowed fix, independent challenge and retest visible. A simulation can validate rules but cannot verify a Frontier deployment.

| Area | Required local evidence |
| --- | --- |
| Discovery and notices | Independent reader, shared vectors and rejection cases. Fresh, delayed, withdrawn and duplicate notices. Browser and Move round trip. |
| Blackout and modularity | Reject stale assignments, revoked bindings, clock regression, split and merge ambiguity. Restore after outage without resurrecting old work. |
| Whisper | Two senders, scoped authenticated encryption, recipient isolation, expiry, replay, key rotation, offline recovery, limits on metadata and revocation. |
| Accord | Named counterparties, exact offer and counteroffer, deadline boundaries, escrow conservation, cancellation, one-use matching proof and settlement, refunds and retry races with test units only. |
| Chorus | Dependencies, competing workers, lease expiry, replacement and completion receipts naming the worker. |
| Integration | Independent agent choices drive a cross-system scenario. Test interruptions and a fresh variant. Clean source export and offline replay. |

The original trials were local and used disposable signing identities. Their results leave interoperability, governance and security questions for builder review.

### Exercise bounds

Hosted gpt-6.1-terra, low effort, at most three workers at once. Each field wave is limited to 15 minutes and 12 calls per worker, no unattended service. Model snapshot, provider performance counters and sampling controls are unavailable. Node 22.22.1, Python 3, the pinned Sui environment and disposable SQLite stores. Scratch limit 5 GiB including isolated chain data, no new model downloads or Docker resources. Only synthetic examples, reviewed evidence and test sources are retained.

</details>
