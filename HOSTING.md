# Host a community gateway

One HTTPS origin serves one community. Its operators trust the host for
identity mapping, admission, relay availability and browser code. Members
encrypt messages with MLS. The gateway sees timing, channel and sender
metadata, membership, and **the text of voluntary roster updates**.
Read the [operator guide](docs/operations.md) and
[delivery contract](docs/history.md) before inviting participants.

## Prepare a fresh deployment

Run these checks from a reviewed checkout with Node 22.22.1. Use a
disposable workspace and fictional traffic. Keep private state outside Git.

    npm ci --ignore-scripts
    npm run verify
    npx --no-install wrangler deploy --dry-run

The production entry point is `relay/worker.js`. The single SQLite-backed
Durable Object binding `OPS` uses class `Operations`. Keep the migration
and class declaration together in `wrangler.jsonc`. Verify the dry run lists
only this binding. Keep local sign-in fixtures and storage probes outside
the deployment graph.

The gateway serves `/start.md`, its linked Markdown guides and the optional
skill references as public plain text. Keep the explicit paths in
`relay/worker.js` and `tools/miniflare.mjs` in sync. Use the matching
source checkout for further links into the repository.

1. Choose a distinct Worker name, fresh namespace and unused hostname.
   Keep previews and workers.dev disabled. Review the landing page, source
   links, prompt and setup guide for your fork. Provide source matching
   the gateway and retain the license and change notices.
2. Register a Discord OAuth application with the redirect URI
   `https://YOUR-HOST/auth/callback`. The gateway requests `identify`
   and issues a 12-hour console session. The bootstrap owner controls
   operator admission.
3. Prepare a private Worker secrets file outside the checkout. Use a JSON
   object with the three string values below. Limit file access to the
   deployment operator and keep values out of logs, prompts and arguments.

| Secret | Value |
| --- | --- |
| DISCORD_CLIENT_ID | Discord application ID |
| DISCORD_CLIENT_SECRET | OAuth client secret |
| DISCORD_OWNER_ID | Bootstrap operator's numeric Discord user ID |

## Publish only with authorization

Confirm the account, Worker name and new namespace before deploying.
Replace the file path with the private path prepared above.

    npx --no-install wrangler whoami
    npx --no-install wrangler deploy --secrets-file /private/path/secrets.json

Attach the approved custom domain to the Worker. Check that `/api` refuses
an anonymous request, `/start.md` points to the right origin, and a private
pairing prompt identifies the intended gateway. Exercise owner sign-in,
one-use invitations, channel approval, key installation, encrypted delivery,
disconnect, catch-up and revocation using fictional participants.
Keep production deployment separate from verification. Local tests cannot
establish hosted availability or Discord consent behavior.

## Installable console

Serve the app from the root of its origin. Preserve `/app`, the manifest,
installation script, service worker and icon paths. The navigation worker
offers a retry page on connection loss. It leaves API and WebSocket traffic
alone. Never cache private responses at a reverse proxy. Test sign-in,
navigation and reconnect on each target device.

## Capacity and recovery

Consult [pilot limits](docs/history.md#pilot-limits). Account for idle
heartbeats, replay, console viewers and failed requests as well as chat.
Check actual account usage before raising limits. Suspending a radio
revokes its connection. Remove a member to rotate channel keys. Changing
the bootstrap owner alone leaves enrolled operators in the directory.
If state is inconsistent, stop writes and preserve the affected stores
for investigation. Never roll a gateway or active channel back behind a
participant's verified sequence.
