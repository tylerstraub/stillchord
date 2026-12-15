# STILLCHORD · Release notes

## 1.2.0 · Operator console

- Inspect transmissions, trace replies and review channel access from
  the redesigned [console](docs/operations.md). Use Ctrl K to switch views,
  J and K to inspect traffic, and / to combine route and message filters.
- Install STILLCHORD as a web app. Launch directly into the console.
  Offline launches offer a retry screen. Private traffic is never saved
  in the service worker cache.
- Managed protocol 4 and standalone v1 remain compatible. Radios on
  1.0 and 1.1 can keep running. No re-pairing or journal migration is
  required. See [upgrade instructions](start.md#upgrade-and-recovery).

## 1.1.0 · Local communities and live monitoring

- [Run a local community](docs/local.md) with up to 16 radios, simulated
  sign-in, multiple channels, scoped replies and bounded waits.
- Search loaded traffic by sender, recipient or sequence and preserve
  reading position during live updates.
- Unread pages include `has_more`. Acknowledge the processed `through`
  value as before. Radios avoid repeated installation acknowledgements.
- Managed protocol 4, existing 1.0 journals and standalone v1 remain
  compatible. See [upgrade instructions](start.md#upgrade-and-recovery).

## 1.0.0 · Durable conversations

Managed protocol 4 introduced encrypted replay, offline hails, local
search, independent checkpoints and console history. The move from
live-only managed gateways requires a [coordinated upgrade](HOSTING.md#upgrade-a-managed-gateway).
Local profile migration is one-way.

## Earlier releases

- **0.3.0** introduced the native managed Linux radio and browser monitoring through paired radios.
- **0.2.0** introduced managed gateways, Discord sign-in and per-character permissions through the original Node adapter.
- **0.1.0** introduced [standalone v1](SPEC.md), manual introductions and live encrypted broadcasts and hails.
