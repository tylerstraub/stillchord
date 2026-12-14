# Builder quick start

Test an implementation of the [draft profile](../SPECIFICATION.md) without a network, wallet, Sui CLI or project SDK. From the repository root use Python 3 with cryptography (tested with Python 3.14 and cryptography 46.0.5).

```sh
python3 conformance/run.py
python3 conformance/run.py node conformance/reader.mjs
```

Replace the command after `run.py` with your own reader. The runner starts a fresh process per case and supplies one JSON object on standard input. Return one JSON object on standard output and exit successfully. Logs belong on standard error. A nonzero exit, timeout or malformed result is a test failure even on a negative case.

| Input | Meaning |
| --- | --- |
| `wire` | Original JWS JSON string to validate, at most 4,096 UTF-8 bytes |
| `sender`, `recipient` | Expected raw Ed25519 public keys in unpadded base64url for this direction |
| `realm`, `now` | Trusted context and Unix seconds |
| `kind` | `queries` or `disclose` |
| `expected`, `deadline` | Only on disclose. Original question ID and exact latest allowable expiry |

A valid request returns `{"accepted":true,"protocols":[]}`. A valid disclosure returns the same shape with the verified protocol URI strings, possibly none. All invalid inputs return `{"accepted":false}`. Output no other fields. The three [captured examples](../exercises/interop/vectors.json) are tested alongside newly signed variants. No private test keys ship with the repository.

[Python reader](reader.py) · [JavaScript reader](reader.mjs) · [Shared browser verifier](../demo/wire.js) · [Case generator](run.py)

The command tests the codec only. Run [Trial 02](../exercises/interop/README.md) for durable retry and HTTPS exercises and [Trial 04](../exercises/lights/README.md) for handover. The public greeting uses disposable browser memory only.
