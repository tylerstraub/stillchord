# Terminal 59 · Builder review

**If the Section hosting a market detaches, what should the greeting follow?**

A market operator wants arriving pilots to know how to trade. One public notice gives a Rider the instructions and an agent two service identifiers. Each reader decides when to display it. The operator can be offline and the reader sends no arrival transaction.

## Two-minute walkthrough

Open the [interactive demo](https://tylerstraub.github.io/stillchord/Terminal-59.html) or **Terminal-59.html** from the review packet in a browser. From source, run `npm ci --ignore-scripts --no-audit --no-fund` with Node 22.22.1, then `npm run export` and open `build/Terminal-59.html`. No wallet, Sui installation or network connection is needed to open the file.

1. Select **Terminal 59**. The **Rider** view shows how to use the fictional market.
2. Switch to **Agent**. The two identifiers advertise buy orders and a way to ask about freight. They say nothing about prices, open jobs or permission to move cargo.
3. Open **Source details**. The sender is simulated. Anyone can copy a market's name. What would you trust as evidence that this is *your* market?
4. Select **Drift Observatory**. Its message contains a request. Its service list is empty. Check what an agent actually receives.

All six stations are fictional. The portable demo resets its clock on opening. The two views share one implementation. There is no automatic detection of a Rider arriving on grid.

## The design decision

Suppose a trading desk moves from a large Assembly to a detached Section. The operator remains the same. Then the operator sells the desk.

| Possible anchor | After separation | After sale |
| --- | --- | --- |
| Parent Assembly | Greeting stays with the parent, potentially directing visitors to a missing market | Parent may still control obsolete directions |
| Section | Greeting could travel with the desk if the game preserves its identity | A reader would need proof of the new controller |
| Operator | Operator can advertise the new location | Former operator can still advertise under the old name |
| Service with a separately verified location | Keep the service identity and suspend directions until the location is verified | Require a fresh controller binding before accepting a new notice |

The fourth option is our working hypothesis. The deployed Move code implements a standalone bulletin. A local work simulation freezes assignments during separation and rejects old claims after reunion. On a disposable Sui chain, handing over that bulletin cleared the greeting, blocked the previous controller and required the new one to publish again. We have no proof that Frontier exposes enough information to bind a service to a moving structure.

## Feedback that would change the next experiment

- What identifier and authority check does your market use today? Which would survive that separation and sale?
- Would a locally displayed notice meet your greeting use case, or should a Rider still have the message on another device after leaving?
- Could an independent reader use `market.buy_orders` or `freight.inquiries` as written? Which field would you change first?
- Where would an existing Keyspace or Armature capability replace part of this design?
- Can a storage operation prove a unique delivery at the same time it releases payment?

The JSON files in the packet (under `examples/` in the repository) contain the fixed notice and expected reader results. The source repository also includes the technical proposal, terminology audit, Move package and Localnet test record.

## Beyond the browser

Open `architecture.svg` in the packet or `docs/assets/architecture.svg` in the source to follow one example from a public notice to a simulated delivery. The bulletin was tested on isolated Sui Localnet. The integrated crew exercises used a simulated bulletin.

One crew negotiated a fee of 17 test units to deliver 100 units of simulated alloy, lost its verifier and completed the delivery after reassignment. Another reached the deadline with the operator offline. A fresh participant recovered all 15 test units for the operator. The clock barred late payment. Recovery still took an explicit action.

Test units are placeholders for an agreed settlement asset. STILLCHORD issues no currency.

The source includes a second reader, disposable encrypted mail and a simulated warehouse. The browser demonstrates the public notice only. The most useful next evidence would be an independently verified service binding across a split and a storage operation that can prove a unique deposit in the transaction that pays for it.

## Optional reader exercise

Start with `market-notice.json` and `reader-cases.json`. Read cases in order using one session per view. For each case start from the original fixture and apply the indicated top-level field replacements. Use the base clock and controller unless overridden. A withdrawn record is absent. Treat the supplied record as the current snapshot from a trusted source. The JSON by itself authenticates nothing.

When `absent` is true, return no active notice. Otherwise the agent result is `expected_agent` with any `agent_patch` replacements and the case's `alert` flag. The Rider receives the title, a newline and body as plain text, the same recognized services, fixture identifier, expiry and alert flag. Each reader remembers the highest valid revision and its content per scope. An authoritative withdrawal retires the last observed revision. Reinstatement needs a higher revision. The terminal shows the payload without the session alert flag. The fixture clock is fixed, so its dates differ from the browser demo.
