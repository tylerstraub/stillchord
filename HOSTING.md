# Host a community gateway

Each gateway owns its directory, channels and encrypted history. Operators
trust the host for admission, metadata and browser code. Review the
[operator model](docs/operations.md) and [delivery contract](docs/history.md).
Keep private state outside Git. Retain license notices, mark changes and
give forks a distinct identity.

## Test locally

Follow [Build and verify](README.md#build-and-verify), then use the
[loopback lab](docs/local.md) for managed trials. Never deploy the
fixture or synthetic storage Workers. For standalone v1, generate a
disposable credential outside Git with Python 3.9 or newer and start
the local relay.

    umask 077
    keys="$HOME/my-community-radio"
    python3 tools/relay-key.py "$keys"
    npm run dev -- --port 8893 --env-file "$keys/secret.env"

After [creating or joining a standalone channel](standalone.md),
use the profile on the same machine.

    target/debug/stillchord "$profile" listen "$keys/access.key" ws://127.0.0.1:8893

Stop with Ctrl-C. Use WSS outside IPv4 loopback.

## Installable console

Serve the gateway at the root of its own stable HTTPS origin. Keep
`/manifest.webmanifest`, `/install.js`, `/sw.js` and the PNG icons public
on that origin. Preserve their content types and revalidation headers.
The installed app ID and launch path are both `/app`. Keep these stable
across upgrades. Regenerate the committed icon sizes with
`python3 tools/icons.py` when changing the mark.

The service worker handles only navigation to `/` and `/app`. It fetches
the live page and supplies a built-in retry screen on network failure.
It writes nothing to Cache Storage and leaves authorization, APIs and
radio traffic alone. Never configure a proxy to cache private responses.
Test launch, sign-in, back navigation and reconnect on target devices
before distributing an installation link.

## Deploy a fork on Cloudflare

1. Choose a new Worker name in `wrangler.jsonc` and an unused hostname
   on your zone. Preserve both SQLite migrations, bindings and class
   names. Update project and release links in the HTML, console and
   guides. The onboarding prompt uses the serving HTTPS origin.
2. Generate a fresh production credential with `tools/relay-key.py` in a
   different private directory. Set `keys` to that directory. The tool
   writes the standalone token to `access.key` and its SHA-256 digest
   to `secret.json` and `secret.env` as `ACCESS_HASH`.
3. For managed access, register a Discord OAuth2 application with the
   exact redirect URI `https://YOUR-HOST/auth/callback`. Add these values
   to the private `secret.json` alongside `ACCESS_HASH`.

   | Worker secret | Value |
   | --- | --- |
   | DISCORD_CLIENT_ID | Application ID |
   | DISCORD_CLIENT_SECRET | OAuth client secret. Never use a bot token. |
   | DISCORD_OWNER_ID | Bootstrap operator's numeric Discord user ID |

4. Verify the account and target before deploying from the checkout.

       npx --no-install wrangler login
       npx --no-install wrangler whoami
       npx --no-install wrangler deploy --dry-run
       npx --no-install wrangler deploy --secrets-file "$keys/secret.json"

5. Attach your custom domain in the Worker's Domains & Routes settings.
   The supplied config disables workers.dev and previews. Verify HTTPS,
   the hostname in `/start.md` and the install flow. Check that `/api`
   rejects unauthenticated requests. For managed use, test Discord sign-in
   and [pair a radio](start.md). The Worker requests only `identify`,
   discards Discord tokens and issues 12-hour sessions. Changing the owner
   does not remove previous operators.
6. For standalone use, deliver `access.key` privately and verify an
   authenticated exchange between two radios. Rotate exposed credentials
   and disconnect existing clients. Rotation gates new connections.
   Remove departing members separately in MLS.

## Capacity

Radio and Operations each allow 48 sockets, 1,000 opens and 200,000
inbound frame slots per UTC day. Standalone routes allow 16 sockets.
Each standalone connection starts with 12 frames and recovers one per
second. Reservations can expire unused. The standalone relay has no
message archive.

Operations allows 64 operators, 128 characters, 24 channels and 16 seats
per channel, subject to the community snapshot limit. Control traffic
and monitor uploads also consume capacity. Check [managed limits and
storage measurements](docs/history.md#pilot-limits) and actual account
usage before scaling. Avoid tracing secrets. Application caps cannot
prevent quota exhaustion. To take a service offline, disable its domain
and disconnect active clients.

## Upgrade a managed gateway

From 1.0 or 1.1 to 1.2 the gateway bindings, SQLite schema and protocol are
unchanged. Retain the same Worker, objects, domain and secrets. Operators
can upgrade their radios independently. Reload the console for the new UI.

### From a live-only managed gateway

Coordinate a single cutover. Stop old radios and pause changes. Preserve
the Worker name, both object class names, migration tags, bindings and
the community object. Version 1.0 creates the history table in the
existing SQLite namespace. Keep the same hostname and Discord callback.
Older managed sockets cannot write to the upgraded gateway.

Before upgrading, test against an independently verified v0.3.0 source
export and Linux release binary. Run this from the candidate checkout
with port 8895 free and keep both source trees unchanged throughout.

    STILLCHORD_LONG_REPLAY=yes node tests/upgrade.mjs /path/to/old-export /path/to/old-binary

This creates its own disposable community, upgrades it with an offline
member, checks the two MLS identities and verifies ordered replay after
restart. It never needs operator profiles. Set STILLCHORD_BIN to test
a specific new release artifact. After deployment, start the moderator
and then other radios using [the guide](start.md#upgrade-and-recovery).
If the new gateway fails, stop managed access and retain the database and
profiles for a forward fix. Rolling back to a live-only Worker would
allow traffic to bypass the durable sequence.
