# STILLCHORD · First Signal

**What do you support?** First Signal lets one tool ask another that question and verify who signed the answer, which request it belongs to and when it expires.

[Try Player Mail](https://tylerstraub.github.io/stillchord/) · [Run an exchange](QUICKSTART.md) · [Build a reader](conformance/README.md) · [Read the draft](SPECIFICATION.md)

Unofficial EVE Frontier developer preview · Protocol draft 0.1 · Software 0.3.0-alpha.1

## One conversation

A visitor has a trusted contact for a player-run market. It asks which protocols the market supports. The market signs a list, which may be empty. The visitor checks the signature, address, request ID and deadline before displaying it. The exchange ends there. Only the application can decide what to do next.

| Layer | What two builders agree on |
| --- | --- |
| [Core](SPECIFICATION.md) | Signed DIDComm messages, audience, time and duplicate handling |
| [Discovery](profiles/discovery.md) | One Discover Features query and one disclosure |
| [HTTPS](profiles/https.md) | How the first two examples carry those bytes directly |

The caller needs an outbound connection. The desk needs a reachable endpoint. Neither needs a wallet, blockchain write, AI provider or project-operated server. The examples use disposable keys and fictional contacts. They cannot establish who owns a structure or authorize a trade.

## Try it locally

With Python 3.11+, cryptography 46.0.5 and Node 22.22.1 installed, run this from the checkout.

```sh
python3 examples/trial.py
```

Python and Node take turns answering over loopback HTTPS. Both should print a verified echo capability. The [quick start](QUICKSTART.md) includes installation and failure tests.

The [interactive demo](https://tylerstraub.github.io/stillchord/) shows how a Rider and an Agent might read a signed public greeting. Try editing it after signing. The browser simulates both parties and the arrival. It has no live game connection or private mailbox.

## Help test independence

We're looking for a builder to [write a reader](CONTRIBUTING.md) using the draft alone. Report the first place where you needed an assumption. Our implementations share a test harness. Independent operation and live Cycle 8 identity remain open.

[Ten principles](docs/principles.md) · [Roadmap](ROADMAP.md) · [Evidence and archive](research/README.md) · [Security](SECURITY.md) · [Release notes](CHANGELOG.md)

## License and acknowledgments

STILLCHORD is available under [Apache-2.0](LICENSE). The design draws on [Keyspace](https://github.com/loash-industries/keyspace), [Armature](https://github.com/loash-industries/armature) and [Tau Ceti](https://taucetiproject.org/contribute.html). These projects retain their own terms. This community project is unaffiliated with CCP Games. EVE Frontier and its setting belong to their respective rights holders.
