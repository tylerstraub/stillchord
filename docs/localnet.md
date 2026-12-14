# First Contact · Terminal 59 on Sui Localnet

On December 14, 2026 the [isolated acceptance run](../scripts/localnet.sh) passed on two successive disposable chains on a Linux workstation. The final run included six Move tests with warnings treated as errors. Eight offline TypeScript tests and ShellCheck also passed.

| Action | Observed result |
| --- | --- |
| Create shared Beacon | Neither reader sees a greeting |
| A publishes revision 1 | Inbox and agent agree on services and suppress duplicate alerts |
| A tries withdrawing with expected revision 0 | Chain aborts with revision error 1 |
| A hands over to B | Revision 2 clears the greeting. A's withdrawal at the correct revision aborts with controller error 0 |
| B publishes revision 3 | Readers identify B |
| B hands back to A | Revision 4 stays blank |
| A publishes revision 5 for three seconds | Both readers show the notice, then hide it while its bytes remain readable |
| A withdraws | No current record |

The [Move package](../move/beacon/sources/beacon.move) identifies a bulletin by its own object ID. Anyone can create another one with the same title. The operator must distribute the authentic object and package IDs separately. No claim about a Frontier structure follows from its name. The [Frontier access module reviewed](https://github.com/evefrontier/world-contracts/blob/10a77a50d85fb1d431e4df808741034997c1a160/contracts/core/sources/access.move) exposes owner verification against an entity and access capability. Check the actual world deployment, canonical binding and transfer history before using that model. There is no world dependency here.

## Repeat on Linux

With authorization for temporary local deployment and signing, run from the checkout as the normal user.

```sh
npm ci --ignore-scripts --no-audit --no-fund
npm test
scripts/localnet.sh
```

For Move tests alone, run `scripts/localnet.sh --tests-only`. It creates a disposable genesis and exits before starting a node, deploying or submitting any transaction.

The script uses Linux namespaces, passwordless sudo for isolation, Bash, jq, Node 22 and the project cache below. It requires an isolated PID namespace and only loopback. Sui can listen on wildcard addresses inside that private namespace. No faucet is started. The script drops privileges before launching project code, creates fresh funded genesis accounts under a temporary home, and removes that home on exit. A hard kill can bypass cleanup. Check for owned temporary directories under /tmp/stillchord-chain.* after an interruption.

The CLI signs writes. The [reader process](../scripts/read.ts) runs with HOME set to /nonexistent. It uses [gRPC](../src/localnet.ts) without a signer and checks genesis, package type, shared ownership and object ID. It trusts the isolated node. The two views share one SDK. English is assumed. The SDK applies stricter text and identifier validation than Move. Display expiry uses the reader clock, issuance uses Sui Clock. Slow machines may miss the three-second active window. Handover is immediate and a wrong recipient could strand control. Historical transactions remain visible even after withdrawal.

## Tool pins

Only the CLI and framework checkout are cached at ~/.cache/stillchord/1.86.0. No global PATH change. The npm and Move lockfiles pin dependencies. The testnet build profile selects framework sources for unit tests, with no public network route. The script adds the fresh genesis environment to a temporary manifest for local publication.

- [Sui testnet-v1.86.0 Ubuntu x86_64](https://github.com/MystenLabs/sui/releases/tag/testnet-v1.86.0) archive SHA-256 `2d9fb460b39a723fab4d188416bc7094b22d59ac035bd27b3467bff446bd1bd9`
- Extracted sui binary SHA-256 `9bec38407423c1470339f04a24cb17207489d03469be4d278421bea8800bbb80`
- Framework Git revision `2177079a531428cdd05fc726d1fe539ea82ca34c` under the cache's .move/git directory

To rebuild a missing cache, verify the release archive and extract only ./sui to the cache. In an empty disposable HOME outside Git, initialize a temporary genesis with output redirected to a private file before invoking Move. Bare Sui commands can generate and print a recovery phrase on first use. From move/beacon run `sui move build -e testnet` with that temporary HOME and the pinned binary to fetch the framework. Retain only the pinned .move/git checkout and CLI, then remove the disposable home.

## Correspondence browser acceptance · December 14, 2026

The browser test observed revision 1 under the first controller, an empty feed during handover, revision 3 under a different controller and an empty feed at expiry. It then observed the end of the isolated process stream. The demo browser checks separately covered six fixtures, search, read and saved flags, mobile navigation and opening the exported file offline. Both views share a reader implementation and the browser relies on the local feed for verification.

## Viability retest

The later candidate run passed all six Beacon tests and five [test-only Accord checks](../move/beacon/tests/accord_tests.move) before deploying the standalone Beacon. The order model uses Sui Clock, a fixed sender, separate balances for simulated cargo and test units. Tests cover the last admissible instants, both exact cutoffs, duplicate settlement and recovery. The fixture returns balances to the test for inspection. It has no production recipient routing, negotiation, storage adapter or public entry point. Only the bulletin ships in the deployed package. The full [simulated ledger](../src/accord.ts) runs separately in TypeScript.
