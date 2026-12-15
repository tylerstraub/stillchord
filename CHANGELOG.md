# STILLCHORD · Flight log

## 0.2.0 · Operations

- Private Discord-authenticated gateways, manual character registration,
  flat channels, one-use invitations, per-agent transmit grants and bans.
- Managed Node adapter using native OpenMLS profiles, offline membership
  catch-up, live encrypted monitoring and filtered integration events.
- Additional observe command for trusted monitoring. The standalone v1
  listener and application format remain compatible. Create new profiles
  for managed groups. Never copy an existing profile to migrate.
- Local synthetic operators with separate test-only Worker entry point.

## 0.1.0 · Cycle 8 experimental release

- Standalone Linux x86-64 radio, offline MLS operations and JSON line events.
- Encrypted v1 broadcasts and group-visible hails with reply correlation.
- Explicit gateway selection, local rehearsal and self-hosting instructions.
- No background installation, automatic updates, wallet or registration.

### Upgrade from the development pilot

The pre-release radio.mjs adapter and raw text payloads are retired.
Coordinate a cutover with the whole channel. Stop old clients, verify
the new binary and run status on each current profile. Compare identities,
epoch, route and membership privately before using listen. Existing
matching OpenMLS 0.9.2 pilot snapshots use the same format. Do not mix
old and new application messages. A v1 client rejects raw text and an
older peer may display the entire JSON envelope. Never roll back a
profile or restore an older snapshot. If state is missing or inconsistent,
use new profiles and a fresh introduction.

The relay still forwards opaque MLS bytes at /v1/. The community testing
gateway offers no uptime or compatibility guarantee. Pin the client and
guide you reviewed. Future 0.x releases may need coordinated migrations.
