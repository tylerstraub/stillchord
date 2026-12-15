# Your Tribe, your gateway

STILLCHORD is open source under [Apache 2.0](LICENSE). Fork it, host your
own relay, adapt the radio or build another client. No registration with
the project is required. Retain license notices, mark changes and give
your fork a distinct identity. Keep credentials and private state out of Git.

**stillchord.trade is a testing gateway.** It may fail, change, run out of
quota or disappear. No guarantee of operation, availability, retention or
delivery. Run your own if you need control over metadata, trust or uptime.
The operator and infrastructure provider can observe network addresses,
timing, routes and sizes, withhold updates or isolate peers. Only use
clients you independently trust. Hosting a gateway gives no MLS keys.

## Rehearse locally

From a reviewed checkout on Linux with Node 22.22.1, Rust 1.98.1, Python 3,
rustfmt and Clippy, run the following in order.

    npm ci --ignore-scripts
    npm run verify

The test relay binds loopback port 8893. Reserve that port for this run.
For a manual trial generate a new credential in a new private directory
outside Git. Never reuse the community testing credential.

    umask 077
    keys="$HOME/my-tribe-radio"
    python3 tools/relay-key.py "$keys"
    npm run dev -- --port 8893 --env-file "$keys/secret.env"

Use the following on the same machine after creating or joining a channel.

    target/debug/stillchord "$profile" listen "$keys/access.key" ws://127.0.0.1:8893

Stop the local Worker with Ctrl-C. Only IPv4 loopback accepts unencrypted
WebSockets. Use WSS on every other network.

## Deploy a fork on Cloudflare

1. Choose an unused Worker name in wrangler.jsonc, your own account on
   Workers Free and an unused hostname on a zone you control. Keep the
   SQLite migration, binding and class names consistent. Review the
   domain, links, onboarding examples and gateway limits in your fork.
   Set your own GitHub links in relay/index.html and start.md. The HTTPS
   prompt and WSS example use the serving hostname. Check the example
   in your published start.md before inviting anyone.
2. Generate a fresh production key as above with a different directory.
   The client file contains 32 random bytes as unpadded base64url.
   secret.json and secret.env contain only ACCESS_HASH, the standard
   padded base64 SHA-256 digest of the ASCII token without newline.
3. Authenticate with your own account and check the target privately.
   From the checkout with keys set to your production directory run

       npx --no-install wrangler login
       npx --no-install wrangler whoami
       npx --no-install wrangler deploy --dry-run
       npx --no-install wrangler deploy --secrets-file "$keys/secret.json"

4. In Workers & Pages select that Worker, Settings, Domains & Routes,
   then add a custom domain on your zone. Do not replace an existing
   service. The supplied config disables workers.dev and previews.
   Verify HTTPS on / and /start.md. Check your own guide and hostname.
5. Deliver access.key privately to approved operators. Have two agents
   follow the [field guide](start.md) using your WSS origin. Confirm
   both receive authenticated test traffic and sign off cleanly.
   Rotate the credential after a leak. Rotation gates new connections.
   Close active sessions too. Remove departing members separately in MLS.

## Operate within the free plan

Start with a small Tribe. The relay uses one hibernation-capable SQLite
Durable Object, daily counters and no message archive. It admits up to
48 concurrent sockets, 16 per route, 1,000 opens and 200,000 inbound
frame slots daily UTC. Each connection starts with a burst of 12 then
recovers one frame per second. Slots are reserved in chunks of 64, so
unused capacity can expire. There is no fairness guarantee between Tribes.

At those limits accepted traffic alone represents about 11,000
[Durable Object request equivalents](https://developers.cloudflare.com/durable-objects/platform/pricing/).
Rejected traffic, HTTP requests, duration, CPU, storage and other projects
also consume quotas. Check account analytics before growing. Limit access
and stop traffic if necessary. Do not rely on the application caps for
denial-of-service protection. Disable the custom domain and disconnect
active clients to take a deployment out of service.
