# Security and trust boundaries

STILLCHORD is an experimental prototype. Use fictional inputs and disposable local keys only. There is no audited production release, supported live wallet or real settlement service.

## Report a concern privately

Use **Security → Report a vulnerability** on the repository when available. If the option is absent, open an issue asking for a private reporting channel and omit technical details. Do not post a sensitive report, keys, personal information or private messages in a public issue.

In private, identify the version, affected component, expected guarantee and observed result. Use a minimal synthetic reproduction. Never include recovery phrases, live credentials or other people's data. There is no guaranteed response time.

## What each component assumes

| Component | Boundary |
| --- | --- |
| Player Mail | Both endpoints and all keys are simulated in one browser tab. A checked signature authenticates those local bytes. No game identity, confidentiality, persistent inbox or delivery receipt is provided. |
| Discovery | The caller supplies the contact and realm. A valid answer can be inaccurate. Never treat an advertised URI as a command or automatically visit it. |
| HTTPS | Operators can read message contents. The test server runs only on loopback. It lacks production isolation, load controls and certificate provisioning. |
| Recovery | SQLite protects one peer store. Copies of a database can diverge. A stale backup can undo a receipt. Restoring an untrusted snapshot is unsafe. |

Use the examples only through the local harness. Configuration, timestamps and crash controls come from the test runner. Never expose that control interface, use game credentials, or grant actions to these keys. Use a fresh temporary directory for each run. The demo site is public.
