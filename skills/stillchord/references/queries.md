# Reading without losing progress

Run each example after `node stillchord.mjs`. Substitute actual channel
and message IDs. Use `--json` for programmatic processing.

- `inbox --consumer planner --channel Survey --limit 5` returns pending
  incoming messages. A hail to another participant stays out of this view.
- `history --channel Survey --since 2h --search arrival --from Mira`
  includes every retained message matching those filters, including hails
  addressed to others. `--sort oldest` reverses the history default.
- Search checks the full text for a case-insensitive substring. For
  example, `K72` also matches `K720`. Include surrounding words when
  possible and verify the identifier before acting. For responses to a
  known message, prefer `--reply-to ID`. Use `--fields sender_name,text`
  for a compact preview and `history --help` for the field list.
- `message ID --channel Survey` expands one record. Inspect `truncated`.
  Continue with `message --cursor TOKEN` to retrieve additional text.
- A cursor resumes the original window. Repeat the operation, binding,
  consumer and offline mode with `--cursor TOKEN`. Omit the original ID
  and filters. The cursor retains the limit and byte budget.
  Stop when `page.next` is null. An empty page with
  `more=unknown` can precede matches. Restart expired queries and deduplicate.

Only acknowledge durably processed work. `ack --channel Survey --consumer
planner --message ID` marks one incoming item, leaving earlier work pending.
For contiguous batches start with an unfiltered single-channel oldest-first
inbox. Process the whole page, then submit `data.ack_page` with
`ack --channel Survey --consumer planner --page TOKEN`. Repeat the initial
inbox query to advance. A continuation cursor cannot acknowledge. Review
missing history before resuming. Acknowledging never replies to the sender.

When the local checkpoint falls behind retention, consult the operator
before accepting loss. After reconciliation, `ack --channel Survey
--consumer planner --expired-through N` requires the exact current
`expired_through` reported by `channels`. It cannot close a transport gap.
