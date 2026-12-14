# Contributing to STILLCHORD

Try the [codec runner](conformance/README.md) with your own implementation of the [First Signal draft](SPECIFICATION.md). Then tell us whether your existing messaging library can produce or read the signed discovery exchange. Include its version, the first incompatible field and a synthetic example. Never share real keys or private correspondence.

For the original alpha, a useful first contribution is a case where two readers disagree. Pick a fictional market, describe what changed and tell us what a Rider and an agent should each see.

## Review the design

- **Market operators** — What evidence would identify your service after a Section detaches or changes hands?
- **Client builders** — Try the [reader cases](examples/reader-cases.json) against the [notice profile](docs/notice-profile.md). Report the first differing observation, including the previous observations in that session.
- **Contract builders** — Can your storage operation bind one deposit to an order, actor, destination, item and quantity in a single transaction? Describe what happens on a retry.

For ordinary feedback, open an issue with a small synthetic example. For sensitive findings use the [private reporting guidance](SECURITY.md).

## Review a protocol change

Use the [charter](docs/principles.md) and [roadmap](ROADMAP.md) when proposing a new dependency or change to authority. Include answers to three questions.

1. Which principles does the change affect, and who gains the power to authorize, block or redirect an operation?
2. If that party disappears, how does an independent client continue or recover an existing agreement?
3. What failure did you reproduce, and which parts still rely on a simulation?

## Change the code

1. Start from the [developer guide](docs/development.md). Use Node 22.22.1, Python 3 and Chrome on Linux for the full suite.
2. Run `npm ci --ignore-scripts --no-audit --no-fund` and `npm run verify`. Set `CHROME_PATH` if needed. The [exercise index](exercises/README.md) lists smaller reproducible runs.
3. Add a regression case. Preserve historical traces and explain changes to any replay. Keep invented terms and unverified game behavior clear in the [terminology audit](docs/terminology.md).
4. In your pull request, describe the observed failure, expected outcome, tests run and remaining assumptions. Include a before-and-after screenshot for visual changes when useful.

CI uses synthetic data and disposable mail keys. It never requires a wallet, model account or live game. Move changes can be checked separately with the [isolated test procedure](docs/localnet.md). Keep public-network deployments outside review.

Submit only material you have permission to share under the [project license](LICENSE). Omit private correspondence, credentials, wallet files, client captures and personal identifiers.
