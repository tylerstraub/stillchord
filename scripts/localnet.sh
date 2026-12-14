#!/usr/bin/env bash
# Run from the repository root. Use only a fresh namespace and disposable genesis.
set -euo pipefail
umask 077
if [[ ${1-} != --isolated ]]; then
  [[ $# -le 1 ]] || exit 2
  case ${1-} in ""|--feed|--tests-only|--cost|--lights) ;; *) echo "Unknown Localnet mode" >&2; exit 2 ;; esac
  [[ $EUID != 0 && -f build/scripts/read.js ]]
  if [[ ${1-} == --cost || ${1-} == --lights ]]; then
    [[ -f exercises/interop/node_modules/didcomm-node/index_bg.wasm ]] || {
      echo "Install the Trial 02 dependency first" >&2
      exit 1
    }
  fi
  tools=$HOME/.cache/stillchord/1.86.0
  cli=$tools/sui
  [[ $(sha256sum "$cli" | cut -d' ' -f1) == 9bec38407423c1470339f04a24cb17207489d03469be4d278421bea8800bbb80 ]]
  cache=$tools/.move
  [[ -d $cache/git ]]
  # Root configures the namespace only. Run all project code as the caller.
  exec sudo -n /usr/bin/unshare --net --pid --fork --mount-proc --kill-child /bin/sh -ec '
    /usr/sbin/ip link set lo up
    exec /usr/bin/setpriv --reuid="$1" --regid="$2" --clear-groups /usr/bin/env -i PATH=/usr/bin:/bin CLI="$3" CACHE="$4" /bin/bash scripts/localnet.sh --isolated "$5"
  ' sh "$(id -u)" "$(id -g)" "$cli" "$cache" "${1-}"
fi

[[ $EUID != 0 && $$ == 1 && $(ip -o link show | awk '{print $2}') == lo: ]]
root=$PWD
export HOME
HOME=$(mktemp -d /tmp/stillchord-chain.XXXXXXXX)
cleanup() {
  if [[ -n ${server-} ]]; then
    kill "$server" 2>/dev/null || true
    wait "$server" || true
  fi
  rm -r -- "$HOME"
}
trap cleanup EXIT
trap 'exit 1' INT TERM
cd "$HOME"
mkdir .move package
mkdir .move/git
cp -r "${CACHE:?}/git/https___github_com_MystenLabs_sui_git_2177079a531428cdd05fc726d1fe539ea82ca34c" .move/git/
cp -r "$root"/move/beacon/{sources,tests,Move.toml,Move.lock} package/
if [[ ${2-} == --cost ]]; then cp "$root/exercises/cost/cost.move" package/sources/; fi
if [[ ${2-} == --lights ]]; then cp "$root/exercises/lights/contact.move" package/sources/; fi
"$CLI" genesis --committee-size 1 > genesis.log 2>&1
[[ $("$CLI" client active-env) == localnet ]]
(cd package && "$CLI" move test -e testnet --warnings-are-errors)
if [[ ${2-} == --tests-only ]]; then exit 0; fi
"$CLI" start > node.log 2>&1 &
server=$!
client() { "$CLI" client "$@"; }
for _ in {1..40}; do
  if client chain-identifier --json > chain.json 2>/dev/null; then break; fi
  sleep 0.5
done
chain=$(jq -er .base58 chain.json)
printf '\n[environments]\nlocalnet = "%s"\n' "$(jq -er .hex chain.json)" >> package/Move.toml
a=$(client active-address)
b=$(client addresses --json | jq -er --arg a "$a" '[.addresses[][1] | select(. != $a)][0]')
client publish package --json > pub.json
pkg=$(jq -er '.objectChanges[] | select(.type=="published").packageId' pub.json)
if [[ ${2-} == --cost ]]; then
  node "$root/exercises/cost/measure.mjs" "$chain" "$pkg" < "$HOME/.sui/sui_config/sui.keystore"
  exit 0
fi
if [[ ${2-} == --lights ]]; then
  python3 "$root/exercises/lights/trial.py" "$chain" "$pkg" "$a" "$b" "$server"
  exit 0
fi
invoke() {
  local fn=$1
  shift
  client call --package "$pkg" --module beacon --function "$fn" "$@" --json
}
invoke create > create.json
id=$(jq -er '.objectChanges[] | select(.type=="created").objectId' create.json)
check() {
  HOME=/nonexistent node "$root/build/scripts/read.js" "$chain" "$pkg" "$id" "$@"
}
notice() {
  invoke publish --args "$id" "$1" "$(jq -r .title "$root/examples/market-notice.json")" \
    "$(jq -r .body "$root/examples/market-notice.json")" \
    "$(jq -c .services "$root/examples/market-notice.json")" "$2" 0x6 > tx.json
}
reject() {
  if invoke withdraw --args "$id" "$1" > rejected.log 2>&1; then exit 1; fi
  grep -q "beacon::authorize.*with code $2$" rejected.log
  echo "Rejected withdraw at revision $1 with abort $2"
}
if [[ ${2-} == --feed ]]; then
  stream() { HOME=/nonexistent node "$root/build/scripts/feed.js" "$chain" "$pkg" "$id" "$1"; }
  notice 0 120000
  stream 60000
  invoke handover --args "$id" 1 "$b" > tx.json
  stream 5000
  client switch --address "$b" > switch.log
  notice 2 45000
  stream 50000
  exit 0
fi
check blank
notice 0 60000
check active 1 "$a"
reject 0 1
invoke handover --args "$id" 1 "$b" > tx.json
check blank
reject 2 0
client switch --address "$b" > switch.log
notice 2 60000
check active 3 "$b"
invoke handover --args "$id" 3 "$a" > tx.json
check blank
client switch --address "$a" > switch.log
notice 4 3000
check active 5 "$a"
sleep 4
check expired
invoke withdraw --args "$id" 5 > tx.json
check blank
echo "Terminal 59 Localnet passed"
