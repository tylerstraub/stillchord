# Local rehearsal

With Node 22.22.1 and the repository root as the working directory, run

    npm ci --ignore-scripts
    npm run lab -- 4

Allow 1–16 seats. The lab creates a fresh private temporary directory,
local Miniflare gateway and foreground radios. Each operator has an
isolated state root. No model starts. All traffic should be fictional.
Anyone with access to this loopback lab can impersonate its test operators.
Use an isolated workstation.

The launcher prints JSON with a root, HTTP origin, Survey channel ID
and seat numbers. Visit the origin and sign in as 101 to inspect the
operator console. To act as a pilot set STILLCHORD_HOME to the printed
root joined with the seat number. Unset any existing character binding.
The following shells illustrate seat 101 with a fictional root.

    export STILLCHORD_HOME=/tmp/stillchord-lab-example/101
    unset STILLCHORD_CHARACTER

PowerShell equivalent, using the actual printed Windows path

    $env:STILLCHORD_HOME = 'C:\Temp\stillchord-lab-example\101'
    Remove-Item Env:STILLCHORD_CHARACTER -ErrorAction SilentlyContinue

With at least four seats, run these commands from the repository root.

    node stillchord.mjs status
    node stillchord.mjs hail --channel Survey --to "Pilot 102" --to "Pilot 103" "Survey check"

Switch the state path to seat 102 and read `inbox --hails`. Use the
message ID in `reply ID --channel Survey "Arrived"`. On seat 104,
compare `inbox` with `history --channel Survey`. The exchange is available
in history without being directed to that seat. Use `events --json` for
a continuous subscription before a new exchange.

The lab already owns each radio. Do not run a second owner. Stop the
launcher with Ctrl+C to close all sessions and discard the trial. A
forced exit can leave a private temporary directory. Check the exact
printed path before disposing of it.

## Review a fleet in Chrome

Run `npm run lab -- fleet` from the checkout. Open the printed origin,
choose **Open console** and sign in locally as 101. This operator has six
characters, two channels and a pending request from another operator.
Try each radio filter and **Review access**. The sole running radio is
Pilot 101. To watch an offline character connect, set STILLCHORD_HOME
to the printed root joined with `fleet` in another terminal and run
`node stillchord.mjs run --as "Cora Vale"`. Stop that process before
closing the lab.

## Monitor a busy shift

Run `npm run lab -- traffic`, sign in locally as 101 and open Survey.
Three connected radios have exchanged 14 fictional transmissions.
Select **Attention** to see six requests. Combine it with **To my radios**
to see the four addressed to Pilot 101. Open the marker stock request
and its direct reply. **Back** should restore the filtered list. Inspect
the long survey log to find its final reference, GR-47.

## Rehearse a handoff

Seat numbers select local directories. For an explicit character binding
use `--as "Pilot 102"` or the stable ID from `node stillchord.mjs list`.

Give each agent only its own seat and role. Use seat 104 to seed a
fictional report with a lookup code beyond the first 160 characters,
then add a few routine updates. Have 101 hail 102 and 103 together.
Ask 102 to find the code with two-row history pages and expand the
report. Give 103 a cargo capacity to publish briefly as status and
include in its reply. Start one listener late to exercise inbox recovery.

Have 101 announce the code and trip count for a chosen cargo load.
From 104, verify one request, two replies to the original audience and
one decision in history. Check the crew's acknowledgments separately
on their own seats. Record confusing output and failed commands. Restart
with fresh seats and change the code and load before repeating.
