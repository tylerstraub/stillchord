# Your first exchange

Use a local checkout on Linux or macOS with Python 3.11+ and Node 22.22.1. Python needs venv support. From a fresh shell run

```sh
git clone https://github.com/tylerstraub/stillchord.git
cd stillchord
python3 -m venv .venv
. .venv/bin/activate
python -m pip install --only-binary=:all: cryptography==46.0.5
python examples/trial.py
```

Expect both lines.

```text
python → node verified https://example.invalid/echo/1.0
node → python verified https://example.invalid/echo/1.0
```

The URI names a capability. The client never visits it. No npm installation, wallet, cloud account or inbound public port is needed for this exercise.

[The driver](examples/trial.py) supplies a trusted route, local certificate, keys and fixed message clock. Each packet starts a fresh [Python](examples/peer.py) or [Node](examples/peer.mjs) process with its own peer's SQLite store. Temporary keys and receipts disappear at the end. Only the driver handles HTTPS. These examples are test programs with trusted control inputs. Keep them on loopback.

## Change one thing

In the answering peer, change the advertised echo version from `1.0` to `2.0`. The other reader should refuse the new capability even though the signature is valid. Restore the original version before running the checks. To try another application, agree on its body schema and identifiers separately. Keep the shared [Discovery fixtures](profiles/discovery.md) unchanged.

## Break it and repeat

```sh
npm test
python examples/trial.py --stress --seed 20261215
```

The first command checks two codecs and runs the exchange with seed 8. The second changes the order of duplicated, crossed and damaged answers. A seed reproduces the delivery schedule. Keys and IDs stay fresh. Both directions must pass. Capture the seed, runtime versions and failing assertion, then add a regression case before changing a reader. [Test your own codec](conformance/README.md) without using either peer.

## Browser demo and full checks

Install Google Chrome, or set `CHROME_PATH` to a compatible Chromium executable. Use an account that can run the browser sandbox.

```sh
npm ci --ignore-scripts --no-audit --no-fund
npm run verify
```

Open `build/First-Signal.html` locally. [Player Mail](demo/README.md) uses a separate public greeting example. Its four packets illustrate the user interface, while the codec tests use the echo fixture.
