# Developer guide

Use Node 22.22.1 and npm. From the repository root, install with `npm ci --ignore-scripts --no-audit --no-fund`. [Exercise commands](../exercises/README.md) cover the local protocol experiments.

## First Signal

Run `npm run export` to produce both offline files. **build/First-Signal.html** uses Web Crypto and works without the experimental SDK. Run `npm run test:mail` with Chrome to verify it. The [codec checks](../conformance/README.md) require Python with cryptography. For the combined local suite install the [separate SDK](../exercises/interop/README.md) and run `npm run candidate`. It includes offline economic calculations, both reference readers, Trials 01 and 02, both browser demos and the review ZIP. It never signs blockchain transactions. Trials 03 and 04 have separate, isolated [Localnet prerequisites](localnet.md).

## Terminal 59

The terminal shows the same public bulletin as a Rider greeting or an agent payload. Search by service or station, save active notices and inspect who published each revision. Read and saved flags stay in browser storage when available. Saving a notice does not preserve its contents after withdrawal or expiry.

The first three commands below use simulated notices. The last two are optional Linux integration tests that create temporary keys and sign transactions. Review the [Localnet prerequisites](localnet.md) before using them.

| Command | Result |
| --- | --- |
| `npm run terminal` | Six simulated stations at http://127.0.0.1:5959 |
| `npm run export` | Open build/Terminal-59.html directly in a browser. Self-contained fictional demo. |
| `npm run test:terminal` | Desktop, mobile and offline browser checks. Set CHROME_PATH if Chrome is outside /usr/bin/google-chrome. |
| `npm run terminal:live` | Temporary signed local deployment with a read-only browser at the same address. See Localnet prerequisites. |
| `npm run test:live` | Run the signed local sequence with a headless browser. |

Run one server at a time. Stop with Ctrl+C. In the Localnet demonstration the public notice appears for about a minute. The controller changes and the bulletin clears. A second signer publishes a 45-second notice. After expiry the chain is removed and the terminal reports Ended. A broken or stale stream clears the current view.

The CLI signs inside the namespace. A separate gRPC reader passes snapshots through a one-way pipe to the loopback server. The browser has no signing route. A local process supplies the verified binding and the browser trusts it. The network names and controller addresses identify disposable test data. No Frontier arrival feed, private messages or persistent archive is connected.

## Run the command-line demo

After installation the demo and unit tests work offline.

```sh
npm test
npm run demo
```

For a different greeting, copy the [fixture](../examples/market-notice.json), change the title, body or services and run `npm run demo -- /path/to/notice.json`. The simulation selects Terminal 59 at noon UTC on December 15, 2026. It prints the Rider and agent views, repeats the visit and advances to expiry.

## How the notice reader works

[demo.ts](../scripts/demo.ts) selects a fictional station identifier and simulated controller independently of the input file. The in-memory writer validates the record, checks the simulated actor and advances a revision counter. Transfer clears the old notice without resetting the counter. The read adapter returns the current controller and a copy of the canonical record together. This avoids trusting arbitrary message content just because it carries a familiar revision.

The [client](../src/clients.ts) checks scope, publisher, shape and time before updating its session's alert history. The inbox renders plain text. The agent returns only typed identifiers, expiry and known services. Neither reader signs or invokes anything. A source failure propagates to the caller. There is no fallback to old data.

[Keyspace's public exports](https://github.com/loash-industries/keyspace/blob/main/src/index.ts) inspired separate read-only access and pluggable adapters. [Armature Keyspace](https://github.com/loash-industries/armature/blob/main/packages/composites/armature_vault/sources/keyspace/keyspace.move) illustrates explicit authorization checks. The offline notice path uses no external runtime libraries. The separate Whisper experiment uses jose. The Localnet reader uses the Mysten Sui SDK. No encrypted payload is needed for a public greeting.

The [validator](../src/notice.ts) uses a deliberately narrow draft profile. It rejects extra fields, unsafe integers, control and bidirectional override characters, duplicate service identifiers and overly long UTF-8 text. Identifiers use a restricted ASCII alphabet. The language field accepts simple tags. Unknown services are ignored. Revisit these choices with a second implementer.

**Limits.** In the offline demo, anyone running the fixture can impersonate the simulated operator. Each reader retains one revision and its content per scope in process memory. The number of scopes is unbounded. The source must throw on uncertain reads and return undefined only for authoritative absence. Readers discard lower revisions and conflicting copies of a revision even across a controller change. New sessions still depend on the source for freshness. See [Last Light](../exercises/last-light/README.md). The browser persists local read and saved flags only. Automatic proximity signals, spam controls, third-party interoperability and real Assembly authorization remain untested. A remote adapter would need bounded input, freshness guarantees and a verified chain and package identity. Reader clocks only affect display. Enforce economic deadlines in Move.

## Sequence for chain work

Use the [roadmap](../ROADMAP.md) for milestone order and acceptance criteria. The environments below describe where to run individual checks.

[First Contact](localnet.md) passed steps 1 and 2 for a standalone bulletin using CLI writes and a TypeScript reader. The following plan also covers future Frontier binding and SDK writes, which remain open.

1. **Move unit tests.** Pin a compatible Sui CLI and world-contract revision after checking the [Frontier environment instructions](https://docs.evefrontier.com/quickstart/environment-setup). Use [sui move test](https://move-book.com/reference/unit-testing/) with a test-only assembly authority and controlled clock. Test creation, update, concurrent stale writes, transfer away and back, and expiry. Include an expected revision on updates. Keep the simulated authority out of deployable code.
2. **Local integration.** Check how an Assembly owner can bind a single canonical notice object and how to detect intervening transfers. Comparing current owner alone misses a transfer away and back. If necessary track an ownership generation or use an owner-controlled pointer invalidated by transfer. Without this binding, describe only a standalone bulletin. On a disposable loopback-only [Sui local network](https://docs.sui.io/getting-started/onboarding/local-network), connect a writer and read adapter to the same package and repeat the TypeScript cases. Confirm visibility from a second process with no signer. Check listener addresses including the faucet before starting services.
3. **Shared Testnet trial.** After approval, agree with the other implementation team on chain, tenant, world package, Assembly identity and notice package. Use dedicated development keys outside Git and [free test gas](https://docs.sui.io/getting-started/onboarding/get-coins). Exchange only public object IDs and fictional content. Have a second implementation resolve and interpret the same revision. Compare observed behavior after transfer and expiry. Public Testnet alone does not create a Frontier Assembly or provide game access.
4. **Frontier trial.** Verify explicit Assembly lookup first. Add arrival detection only if the supported game interface supplies it. Treat private threads, Seal configuration and storage retention as separate experiments.

The network stages require separate authorization for deployment and signing. No public network is needed to run the present demo.

## Interactive GitHub Pages demo

Run `npm run pages` with Chrome installed to prepare `build/pages/`. The site includes First Signal at the root, the earlier `Terminal-59.html`, `preview.png` and `LICENSE.txt`. For a fork, update the project URL in `scripts/pages.mjs` before deploying. In Terminal 59, all six fictional stations, the Rider and Agent views, search, filters and saved flags run in the browser. The fixture clock starts when the page opens. Saved flags use browser storage on the site origin. There is no wallet connection, live feed or settlement service.

For a public release, select **GitHub Actions** under the repository’s **Settings → Pages**. From **Actions → Publish First Signal and Terminal 59**, manually run the [Pages workflow](../.github/workflows/pages.yml) on `main`. Pushes alone never trigger deployment. The build runs the verification suite before uploading the four files. The deploy job uses the GitHub Pages environment. See [GitHub’s Pages workflow guide](https://docs.github.com/en/pages/getting-started-with-github-pages/using-custom-workflows-with-github-pages).

## Release assets

Run `npm run verify` before packaging. Then use `python3 scripts/packet.py` for the portable review ZIP and `npm run preview` for the 1280 × 640 repository social image. Both write under `build/`. The preview uses the terminal’s procedural artwork and requires Chrome. The package version identifies this implementation. The notice wire format retains its separate draft identifier.

The [verification workflow](../.github/workflows/verify.yml) runs the local suite on pull requests and pushes to main. The [Pages workflow](../.github/workflows/pages.yml) repeats it before publishing the portable demo. Neither workflow starts Sui or a model service.
