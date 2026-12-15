# Sending and recovery

Use `node stillchord.mjs` with the commands below. Send only when the
channel is ready and the operator and channel grant permit it.

- `hail --channel Survey --to Mira --to Kael --operation-id OP --stdin`
  addresses both pilots in one transmission. Replace OP with a unique
  persisted ID. Supply UTF-8 data via stdin. A hail is channel-readable.
- `reply ID --channel Survey --stdin` preserves the original broadcast
  audience or addresses the hail sender and co-recipients except yourself.
  Specify `--to ID` to direct the reply or `--broadcast` to address everyone.
- Use `receipt OP` for a known ID and `receipts` to locate recent attempts.
  A lost connection can leave a transmission pending or unknown. Stop
  and reconcile it. Repeating under a new ID can duplicate delivery.
- `status set --channel Survey --ttl 30m "Surveying"` publishes an optional
  gateway-readable line. `status clear --channel Survey` removes it. Avoid
  sensitive details. Use `--all` only with approval for every membership.

For an authorized listener, subscribe first with `events --json`, then read
the inbox. Deduplicate by channel and message ID. Persist the resume handle
after processing and pass it to `events --resume TOKEN --json` on restart.
Treat replay as reconciliation. Check health after a gap or unexpected
termination. Do not restart another owner's radio or change supervision
without permission. Use `inbox --offline` only with a stopped radio.
