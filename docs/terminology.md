# STILLCHORD terminology audit

14 December 2026 · Before the announced launch of Cycle 8

**Keep STILLCHORD. Call the message a public notice. Call the Move object a Beacon.** A Rider can read a notice from Terminal 59 without believing Terminal 59 is an official location, a Beacon is a ship fitting or the sender owns a Frontier structure.

The first pass covered the project name and milestones, lore note, builder proposal, review guide, UI, six demo transmissions, fixture, TypeScript vocabulary and Move object. It compares the twenty entries listed in [The Keep](https://prod.evefrontier.com/en/thekeep), the official whitepaper, news, support and builder material, and the linked source revision. It cannot establish an exhaustive negative across the game, private previews, localized text or future releases.

## Where each term belongs

| Question | Best evidence | Limit |
| --- | --- | --- |
| What happened in the fiction? | The Keep, including who is speaking and which document survived | An in-world advertisement or reconstructed report may be unreliable. |
| What will players call a thing? | Dated release material and the matching game client | A preview can announce a change before it ships. |
| What can a builder actually call? | Matching deployed package and SDK, then versioned source and documentation | Repository HEAD alone cannot identify a live deployment. |
| What did we invent? | This project's source and design notes | Use the project name or mark examples as fictional. |

## People, voices and organizations

| Term | Editorial decision |
| --- | --- |
| Rider, Riders | Preferred name for the player in the setting. Keep the Rider tab. [Overview](https://whitepaper.evefrontier.com/game/overview) |
| Pilot, player, operator | Use lowercase for a role. A pilot flies, a player uses the game, an operator runs a service. The [shipping notification](https://prod.evefrontier.com/en/thekeep/recovered-exclave-shipping-terminal-notification) addresses pilots. No need to replace every occurrence with Rider. |
| Agent, AI pilot | Agent labels our structured view. It does not imply an AI is running. CCP discusses [autonomous agents](https://prod.evefrontier.com/en/news/ai-automation-and-agency-on-the-frontier) and [AI pilots](https://prod.evefrontier.com/en/news/can-a-machine-fly-the-frontier). Neither establishes a new species, a player identity, a ship mind or a signing privilege. |
| Tribe, Syndicate | Capitalize formal groups. The [whitepaper](https://whitepaper.evefrontier.com/game/tribes-and-syndicates) describes Tribes of Riders and Syndicates of Tribes. It does not establish which governance features are live. Armature's OU and Machine are external authorization concepts. |
| Character, wallet, controller | A Rider is a person in the fiction. [Character identity](https://github.com/evefrontier/world-contracts/blob/10a77a50d85fb1d431e4df808741034997c1a160/contracts/character/sources/identity.move) describes a technical association with a wallet and tribe. Our controller is an address allowed to change one bulletin. Never infer all three identities from one address. |

## The name and the story

- [Keeper](https://prod.evefrontier.com/en/thekeep/keeper) is the title of a first-person account. A sensor detects a stellar death and a musical fragment reaches the narrator through a disturbance in the Stillness. The inference of human society belongs to the narrator. The count of notes, repetition interval, deliberate transmission and a communications protocol are all outside that account.
- [The Stillness](https://prod.evefrontier.com/en/thekeep/stillness) is a hypothetical structure underlying space-time. Use **the Stillness** in prose. The suffix **chord** is our metaphor. No claim that the music was literally a chord, or that our software uses Stillness physics.
- Keep **The Keep** for the archive and preserve **KEEP Monitor** for the [named interface](https://support.evefrontier.com/hc/en-us/articles/22684575377052-KEEP-Monitor). The narrative voice of *Keeper*, the archive and the monitor have distinct contexts. Our Inbox is a community interface.
- [Exclave](https://prod.evefrontier.com/en/thekeep/exclave) names Exclave Ventures and describes autonomous protocols outliving their users. The deadline rule is our response to that story. [Archeology IV](https://prod.evefrontier.com/en/thekeep/archeology-4) supports a station and a Keep-provided handshake in the fiction. It grants no API access.
- **The Trinary** denotes [three hypermassive black holes](https://prod.evefrontier.com/en/thekeep/trinary). Spell out **Trinary Exchange** for the [third-party market](https://github.com/loash-industries/armature/blob/main/packages/armature_trading/README.md). **The Vault** has its own [fictional account](https://prod.evefrontier.com/en/thekeep/vault). Do not use it as shorthand for Keyspace or Armature's vault package.
- STILLCHORD, Terminal 59, First Contact, Correspondence, Whisper, Accord and Chorus are project names. HERMES, Dead Letter and Stillwire are retired candidates. None is presented as CCP terminology. A naming collision elsewhere remains possible.

## The Cycle 8 vocabulary boundary

The [Sigils announcement](https://prod.evefrontier.com/en/news/cycle-8-sigils-arrives-15-december) describes a ship or structure as an **Assembly** composed of **Sections**. Assemblies can merge and Sections can detach. Use **cast** for the announced faster-than-light travel mechanic. The announcement itself uses **grid**. Saying a Rider arrived on grid does not tell us that a builder received an event.

The [builder guide](https://docs.evefrontier.com/smart-assemblies/introduction) calls programmable structures **Smart Assemblies**. Preserve that label when discussing that documentation. Avoid calling every new Assembly programmable. Preserve the documented [Smart Character](https://docs.evefrontier.com/smart-assemblies/smart-character) and [Storage Unit](https://docs.evefrontier.com/smart-assemblies/storage-unit) labels in their own contexts.

The [world-contract README at 10a77a5](https://github.com/evefrontier/world-contracts/blob/10a77a50d85fb1d431e4df808741034997c1a160/README.md) places the prior assembly model under v0 and describes an Entity / Component architecture. A gameplay Section cannot be assumed to correspond to a Move Component. [Entity](https://github.com/evefrontier/world-contracts/blob/10a77a50d85fb1d431e4df808741034997c1a160/contracts/core/sources/entity.move) and [EntityKey](https://github.com/evefrontier/world-contracts/blob/10a77a50d85fb1d431e4df808741034997c1a160/contracts/core/sources/entity_key.move) distinguish a tenant-scoped game identifier from the derived object ID. [Access](https://github.com/evefrontier/world-contracts/blob/10a77a50d85fb1d431e4df808741034997c1a160/contracts/core/sources/access.move) describes owner verification and policy resolution.

| Existing spelling | Actual meaning today |
| --- | --- |
| `Assembly`, `assembly` | Draft SDK scope and field. A fixture slug or standalone Beacon object ID. No verified Frontier mapping. Preserve the wire spelling for this review. |
| `network`, `tenant` | A simulated network and demo scope, or a local genesis identifier and the literal standalone scope. Neither selects a live game world. |
| `Beacon`, `controller`, `publisher` | STILLCHORD Move object, its current administrator and the notice issuer. The Localnet adapter uses the controller as publisher. None proves game ownership. |
| public notice, transmission, Inbox | One public posting, its presentation and the local list. No personal delivery, read receipt, private mail or guaranteed retention. Prefer **Public notice** over **Public Beacon** in Rider copy. [Vestiges 0.7.8.0](https://prod.evefrontier.com/en/news/patch-notes-founder-access-0-7-8-0-vestiges) also uses Beacon in an antenna grade. That is a vocabulary overlap, not evidence of an identical game object. |
| `market.notice`, `market.buy_orders`, `freight.inquiries` | Proposed STILLCHORD identifiers. They advertise services. No official actions, rates, assets or transaction permissions are implied. |
| Ghost Protocol | Retain only as a research lead in technical discussion. No launch API, supported grid notification or delegated signer was established by this review. |

## Six invented transmissions

| Sender | What a reader may infer |
| --- | --- |
| Terminal 59 | A fictional market offering its own order list. The shipping chapter numbered 59.01 in the Exclave notice does not establish this terminal. |
| Cinder Relay | A local freight schedule. The berth and route are fictional. |
| Sable Works | A buyer wants alloys. No catalog item, grade, quantity or executable order is asserted. |
| Drift Observatory | Three recurring notes are an original homage to *Keeper*. No attribution to the original signal. |
| Kiln Anchorage | The closure is an operator advisory. The invented rings and moorings establish no docking rules. |
| Pale Archive | A recovery crew requests supplies. The earlier memory substrate wording sounded like an item name without supporting evidence. The fixture slug `vault-3` has no affiliation with the Vault. |

## Review of additions since the first audit

14 December 2026 · Updated for the first public review candidate. The second pass covers proposal changes, operator instructions, exercise reports and traces, packet text, browser labels, SDK and CLI fields, tests and Move fixtures. Original recorded decisions remain historical evidence. The terminology below applies to current examples and replays.

### Payments, cargo and authorship

[CCP’s Terminal guide](https://support.evefrontier.com/hc/en-us/articles/20218856847132-The-Terminal) identifies LUX as in-game currency. The [Frontier FAQ](https://nova.evefrontier.com/en/faq) also discusses EVE Token and player-created currencies. None is a prerequisite for reading a notice or a supported settlement integration here. STILLCHORD neither issues a token nor selects a default Frontier currency.

| Use | Meaning and limits |
| --- | --- |
| Settlement asset, fee | The asset identifies what is owed. The fee is the amount in that asset. The local ledger accepts one asset at a time. No exchange rate, barter engine or token bridge exists. |
| Test unit, `test-unit`, `TestUnit` | Plain-language quantity, fixture identifier and test-only Move type respectively. All stand in for a settlement asset. The earlier accounting label was a placeholder. |
| Simulated alloy, `alloy`, `TestAlloy` | Fictional cargo, fixture item ID and test-only Move type. Use “100 units of simulated alloy” for the cargo and “15 test units” for the fee. No item catalog or grade is implied. |
| Quote, acknowledgment, acceptance | A quote suggests terms. An acknowledgment refers to a received message. Only explicit acceptance of a funded order version commits the named contractor. |
| Completion receipt, deposit receipt | The former records the worker and verified result. The latter records a unique simulated inventory transfer. Work attribution never authorizes payment. |
| Expired, recoverable, refunded | At the cutoff the right to act ends. An unpaid order becomes recoverable. A successful close returns the held amount and records expired for an open order or refunded for an active one. |

### Identity and authority

A **service** is the offering someone is trying to find. A **binding** is evidence connecting the service to its current location and controller. A **binding epoch** is the local board’s generation counter, independent of Sui epochs, Frontier Cycles and notice revisions. A **lease** authorizes temporary work. Its version changes on reassignment. An **order version** identifies proposed terms and stays fixed at acceptance.

The exercise labels parent, module, Ember and Cobalt are fictional lookup keys. A mock detach or restore changes the registry’s view. It establishes no equivalence between a Section, a Move module and a contract Component. The desk is a simulated operator. Courier, hauler, verifier and worker are roles. Scenario names and callsigns convey no official affiliation.

### Project vocabulary

| Name | Where it belongs |
| --- | --- |
| [First Signal](first-signal.md) | Proposed interoperability experiment. Its `hello` operation is a design example. Neither name implies a Frontier feature. |
| Beacon | The standalone Move bulletin. A notice is its current public content. |
| Whisper | Local encrypted correspondence. The browser Inbox displays public notices only. |
| Accord | Local freight agreement simulator and a narrower test-only Move model. |
| Chorus | Shared assignments, verification and temporary leases. |
| Lights Out, Player Mail | Trial names. Player Mail is a public greeting requested on simulated arrival. It makes no claim about in-game mail, proximity detection or live delivery. |
| First Contact, Correspondence | Earlier Localnet and browser milestones. Terminal 59 is the fictional market. |
| Last Light, Listener, False Dawn, Blackout | Notice handover, reader comparison, service ambiguity and interruption exercises. |
| Relay, Voyage, Reprise | The local exercise harness and its two integrated scenarios. Terra identifies the hosted model family used in supervised trials. |

For new examples, identify the source of a game term, label invented places and assets, and distinguish what a reader displays from what a transaction can enforce. Recheck terminology in help text, fixtures, simulated output and review packets whenever a new field appears.

## Recheck at launch

Verify launch vocabulary, live world version, object identity across split, merge and transfer, and any supported discovery events. The unresolved design question is **what should the notice follow if the Section hosting a market detaches?** Until a builder can verify continuity, present only a standalone bulletin. No choice of protocol field name resolves ownership.
