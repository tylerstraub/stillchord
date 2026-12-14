# Trial 03 · The cost of a signal

**Localnet experiment · 14 December 2026.** Keep discovery off chain. A participant with a trusted contact can exchange signed messages without a directory. If a service needs a new on-chain key binding, start with direct lookup by object ID. First check whether existing authority evidence already suffices.

## What we measured

Two fresh disposable genesis runs returned identical [gas summaries](observed.csv) across 18 transactions each, including package publication, warm-ups and an intentional failed rotation. All amounts here are MIST (one billion per SUI). They describe this Localnet version and workload. They cannot predict a live fee schedule.

| Action | Net MIST | Interpretation |
| --- | ---: | --- |
| Register one direct binding | 2,831,699 | Controller, generation and a 32-byte public key |
| Create an empty directory | 2,299,699 | One shared vector of IDs |
| Register and append the first ID | 3,075,029 | 243,330 extra over direct registration, plus directory setup |
| Rotate either binding | 1,000,282 | The stable ID needs no index rewrite |
| Submit a competing stale rotation | 1,000,282 | Aborted on-chain after another rotation won |
| Store both signed packets | 19,244,598 | Original payer, two transactions |
| Delete the two packets | −15,242,478 | Net rebate to a different payer |
| Submit an overdue refund | 354,262 | Same result with a replacement sponsor or a self-funded stranger |

Registration plus one rotation cost **3,831,981** directly or **6,375,010** with a new one-entry directory. A first pass found a fresh gas coin had no prior rebate. Warm-up now gives all three actors comparable starting conditions. Exclude those artificial calls and the combined Beacon/test package publication from marginal costs. Publication alone cost 1,067,615,200 here. The directory is an unbounded list of IDs. Its first insertion says little about scaling or the cost of search. Publication is a substantial setup expense if the application needs new code.

Each charge equals computation plus storage less rebate. The nonrefundable field is informational and already reflected in that arithmetic. [The runner](measure.mjs) checks the sender and gas owner separately and reconciles each action against the payer’s SUI balance change, accounting for principal. A rebate paid to a different party cannot replenish the original sponsor. The runner sets a 50,000,000 MIST transaction budget, which is distinct from the actual charge. See [Sui gas accounting](https://docs.sui.io/develop/transaction-payment/gas-in-sui) and [sponsorship](https://docs.sui.io/develop/transaction-payment/sponsor-txn).

## Where authority and funding matter

- **Lookup.** The client checks the chain and package, reads the binding via gRPC, and compares the controller, generation and messaging key. The indexed path first reads a directory ID. After rotation the new key rejects the old signed fixture and verifies the other peer’s signature. These are historical signature checks with public test keys. The experiment supplies trusted IDs and the intended controller. It establishes no live entity ownership, route, authority history or proof of key possession by that controller.
- **Timing.** Preparing a stale rotation after the first one landed failed in the builder before submission. Preparing a competing transaction while generation zero was still current and submitting it after the winner incurred gas. No second rotation occurred.
- **Recovery.** The [test module](cost.move) holds 1,000,000 MIST for three seconds, payable only to the original funder. Early construction failed. After the chain deadline, an unfunded caller could not build a self-paid recovery. The hold remained unchanged. A different sponsor co-signed the caller’s transaction and the original funder recovered the exact principal. A funded stranger recovered a second hold directly. Both paths omit the first sponsor. Expiry alone moved nothing. This fixture has no general escrow or delivery rules.

## 10,000 greetings

[Traffic replay](traffic.mjs) signed and verified 10,000 distinct query/reply pairs with two ephemeral identities and the Trial 02 codec. It processed 19,310,000 body bytes with no Sui client. One local run took 5,684 ms elapsed and 5,939 ms process CPU. This microbenchmark excludes transport, durable admission, key distribution, indexing and hosting. It uses a fixed fixture clock.

[The scenario calculator](scenarios.py) scales the **two measured packet writes** to 10,000 pairs. It does not submit 20,000 writes. Assume the same body sizes, rates, actors and no batching.

| Design | Projected net MIST |
| --- | ---: |
| Pre-pinned off-chain contact | 0 chain cost, trust supplied externally |
| One binding and rotation | 3,831,981 |
| New directory, one indexed binding and rotation | 6,375,010 |
| Direct binding and rotation plus every packet stored | 192,449,811,981 for the original payer |
| Same with every packet subsequently deleted | 40,025,031,981 combined across both payers |

The packet control stores bytes and reads them back. It provides no on-chain authentication, routing or inbox. A real Frontier authority adapter and a production search index remain unmeasured.

For a separate synthetic scenario, allocate a direct registration, rotation, losing rotation and one hold with recovery across all gas payers. This requires 7,820,624 MIST in net charges, excluding setup. The returned principal is temporary liquidity. At zero paid outcomes, no fee exchange rate covers it. At 100 outcomes each yielding ten net fee units, coverage requires 7,820.624 MIST per fee unit. With ten large outcomes yielding 100 units each and 90 small ones yielding ten, the threshold falls to about 4,116.118. The script also tests ten outcomes and three exchange rates. These assumptions illustrate sensitivity. They imply no preferred currency, actual trade, or commercial viability.

## Reproduce

Use [Trial 02 dependencies](../interop/README.md) and the [isolated Localnet prerequisites](../../docs/localnet.md). From the root, the first two commands run offline. The last command requires separate authorization for disposable local signing and deployment.

```sh
python3 exercises/cost/scenarios.py
node exercises/cost/traffic.mjs
scripts/localnet.sh --cost
```

Compare the final CSV block with the retained summary. The runner copies the extra module only into the temporary package, checks the fresh genesis and uses disposable identities inside a loopback-only network namespace. The launcher removes the keys and chain at exit. No existing wallet, public network or original operator service participates.
