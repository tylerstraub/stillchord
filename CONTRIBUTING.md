# Try an independent reader

Start from [Core](SPECIFICATION.md) and [Discovery](profiles/discovery.md). Implement the [JSON input and output contract](conformance/README.md) using your own library. Run `python3 conformance/run.py your-command` from the repository root. The runner supplies every contact, deadline and packet.

Report the software revision, language and library versions, first failing case, expected and observed decision and any rule you had to infer. Distinguish codec checks from an actual exchange. Use synthetic data. Follow [private reporting guidance](SECURITY.md) for sensitive problems.

For changes, reproduce the failure, add a small case, fix the responsible layer and rerun [verification](QUICKSTART.md). Keep application experiments separate from the shared fixture. Explain any new dependency and what happens when it disappears under the [charter](docs/principles.md).
