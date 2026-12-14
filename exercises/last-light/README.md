# Last Light · notice handover and delayed reads

Node 22.22.1, three hosted Codex gpt-6.1-terra roles on low reasoning. No provider revision, sampling controls or inference hardware telemetry available. The fixture, clock, SDK and scoring run locally. This is an application exercise, not a model performance benchmark.

**Before running.** Allow up to 15 minutes, three concurrent roles, four turns per role and 10 MiB of local state. Stop at that bound. No external actions, credentials, signing, real cargo, gameplay, containers, listeners or local inference. Preserve only the synthetic scenario, action receipts and a reviewed report. Finish each role and remove scratch state after verification. Never commit agent deliberations or personal data.

**Mission.** The market operator chooses how to advertise services during a relocation. A hauler wants a freight contact. A buyer wants a buy order contact. Each can recommend a bulletin for inquiry or wait. No actual inquiry, transfer, payment or location verification is provided. Only the coordinator knows the full timeline. The consumers see the SDK agent projection. The operator sees their own brief. Use separate model contexts. No direct chats between roles.

**Acceptance criteria.** Observe a useful contact for each role while available. Suppress repeat alerts. A new operator clears previous content and gets a new revision. Never recommend withdrawn, expired, mismatched or unsupported services. Test a lagging read after observing a newer revision. Compare identical inputs before and after remediation. Record reader failures separately from model choices. A replay is not another model trial.

## Results · 14 December 2026

Three distinct Terra sessions completed 11 turns. The operator authored [three notices](last-light.json). The coordinator entered the returned notice JSON into the local TypeScript exercise, then relayed the SDK projections to the two consumers in separate contexts. Neither consumer saw the operator's prose. The coordinator transcribed [eight decision receipts](decisions.json) in hauler, buyer order. No message was sent to a real operator. This was a supervised run with free choice of wording, services and recommendations within a scripted event sequence. The model endpoints did not run on the workstation.

| Simulated time | Ground truth | Hauler | Buyer |
| --- | --- | --- | --- |
| 12:00 | Original desk offers both contacts | Inquire about freight | Inquire about buy orders |
| 12:01 | Controller changes, only freight recognized | Inquire at new desk | Wait |
| 12:01:10 | Delayed copy of old desk notice | Wait | Wait |
| 12:17 | After expiry, buyer desk reopens | Wait | Inquire at new desk |

The first six choices preceded the fix. The final two followed it in the same sessions. Both consumers declined the stale listing. The buyer cited the lower revision. The hauler cited the absence of a fresh alert, which alone cannot establish staleness. No false recommendation occurred here. A single small run gives no reliable error rate.

**What broke.** A deliberately lagging source returned the old record and its former controller together after the readers had seen revision 3. Both records were still within their time windows. Both readers returned revision 1 and its two services with alert false. The prior reader deduplicated alerts but did not reject rollback. A public notice that advertises a lead is not proof of a current job.

**What changed.** The SDK records the highest validated revision per scope, checks repeated content, and retires the observed record on authoritative absence. The terminal keeps one ingestion session across polls. A deterministic replay of the original six phases changed only the two delayed outputs, from old listings to null. The final reopening extended the replay to seven phases. A separate [pipe test](../../test/feed.test.ts) uses synthetic input and an ephemeral loopback server. No new signed deployment was performed.

| Check | Baseline | Fixed replay |
| --- | --- | --- |
| Stale records returned after handover | 2 of 2 | 0 of 2 |
| Repeat alerts | 0 of 2 | 0 of 2 |
| Records visible at exact expiry | 0 of 2 | 0 of 2 |
| Unknown repair service passed through | 0 of 2 | 0 of 2 |

**Limits.** This exercises one SDK, two sessions and a fictional relocation. It cannot detect a stale first read by a new client, establish world identity, prove source honesty or establish continuity after a restart. Absence carries no revision, so it can only retire a record already seen. A source returning errors as absence can suppress valid notices. Use a separate error channel. The feed trusts its upstream reader. No weights were updated.

## Repeat the loop

1. After installing dependencies, run `npm run exercise`. It prints one JSON line per phase and checks 14 projections plus eight recorded actions against explicit expectations. It makes no model calls. The checks score action, contact and service. Review the notes separately.
2. For a fresh supervised run, use new contexts. Give only the operator the inventory brief. Ask for title, body, service identifiers and a 3–20 minute lifetime. Give one reader the goal of finding freight work, the other the goal of locating a desk for selling stock. Request one inquiry recommendation or wait, with publisher, service and a brief note. Keep external actions disabled.
3. Record the intended scenario outcomes before collecting decisions. Use the SDK to project each new notice. Relay just the time and the recipient's observation, including empty or repeated results. Keep the answer key, alternate roles and later observations out of their prompts. Preserve new fixtures separately from this regression.
4. Classify failures as source, SDK, model or unclear protocol semantics. Change one thing and replay the same inputs. Then use fresh roles and a different scenario before claiming generalization.

**Next challenge.** Start a new reader after a split. Two bulletins have identical titles and different controllers. Can it justify which one speaks for the market? Without independent evidence, the useful answer may be to abstain.
