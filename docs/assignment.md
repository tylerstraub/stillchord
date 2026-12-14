# Assignment guarantees · local design draft

A **notice** advertises a service. A **binding** says which bulletin and controller a trusted source currently associates with that service. A **lease** gives one worker a limited period to acknowledge a particular job. A **receipt** records who completed it. Seeing one never implies the others.

In [False Dawn](../exercises/false-dawn/README.md) two markets use the same name. Neither text, a newer revision on another object nor a larger apparent lifetime proves continuity. A separate simulated registry binds the original service to a network, tenant, bulletin ID, publisher and service ID. Every claim, renewal and completion checks this tuple against the current reader output. Real ownership, live revocation and split or merge rules remain open.

## Timing contract

All times are measured against one authoritative clock. Start times are inclusive and end times exclusive. These are illustrative exercise terms, not promised uptime or response times.

| Condition | Rule | Exercise value |
| --- | --- | --- |
| Notice | Stop presenting at expiry | 600 seconds from start |
| Binding | No new authority outside its lifetime | Seconds 10 through 179 |
| Job | No unfinished work survives its hard deadline or the binding deadline | Second 120 at the latest |
| Lease | End at the earliest of now plus the lease term, notice expiry, binding expiry or job deadline | At most 30 seconds |
| Renewal | Current holder and current version only, strictly before expiry. A successful extension consumes the version | No unlimited extension |
| Completion | Accept a current holder's acknowledgement once. Keep the receipt after other deadlines | Terminal |

An idle job becomes claimable at lease expiry only while its overall terms remain valid. If everyone disappears, the clock still determines whether authority exists. No cleanup worker, heartbeat or cancellation by the missing holder is necessary to reject a late action. The simulator advances time explicitly. No background process edits a database at the deadline. A halted clock provides no liveness guarantee.

## Failure semantics

- A single SQLite write transaction covers the check, state change and stored event. Two readers can observe the same open version. Only the first valid write consumes it. The domain function alone provides no locking.
- A stale owner cannot renew or finish a replacement's lease. Seeing the current version confers no identity. Worker labels are trusted in this experiment. A real caller must authenticate independently.
- A timeout has an unknown outcome. Re-read the authoritative status. Confirm completion only for a matching job, worker and consumed version. If the authority is unavailable, wait. Never infer success or failure from silence.
- A missed deadline makes a right unusable. Moving money, refunding escrow, dispatching a replacement or sending a notification requires an executing actor. False Dawn has no broadcaster or settlement mechanism. [Accord](../exercises/relay/README.md) simulates settlement separately.
- The receipt proves an accepted local acknowledgement. It proves neither inventory delivery nor unique execution of an external action. An external sink would need its own operation identity and rejection of stale attempts, or a shared atomic transaction.

## Deliberate limits

False Dawn covers one fixed job and a static trusted binding. It cannot guarantee prompt reassignment, fair selection, continued availability, durable storage under disk loss, clock progress during a network partition, or recovery from two divergent authorities. The harness serializes observations and writes on a single local database. It cannot atomically read a separate live chain and update that database. Before deployment, specify how a binding is revoked mid-lease, how a server establishes trustworthy time after restart, and which system owns final settlement.
