import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Ed25519Keypair } from '@mysten/sui/keypairs/ed25519';
import { SuiGrpcClient } from '@mysten/sui/grpc';
import { Transaction } from '@mysten/sui/transactions';
import { unpack } from '../interop/codec.mjs';
import { setTimeout as sleep } from 'node:timers/promises';

// Only the disposable genesis keystore piped by the isolated launcher.
assert.equal(process.ppid, 1);
assert.match(process.cwd(), /^\/tmp\/stillchord-chain\.[a-zA-Z0-9]+$/);
const [chain, pkg] = process.argv.slice(2);
const client = new SuiGrpcClient({ network: 'localnet', baseUrl: 'http://127.0.0.1:9000' });
assert.equal((await client.getChainIdentifier()).chainIdentifier, chain);
const publication = JSON.parse(readFileSync('pub.json'));
const publisher = publication.transaction.data.sender;
const keys = JSON.parse(readFileSync(0, 'utf8')).map(k => Buffer.from(k, 'base64'))
  .filter(raw => raw.length === 33 && raw[0] === 0)
  .map(raw => Ed25519Keypair.fromSecretKey(raw.subarray(1)))
  .filter(k => k.toSuiAddress() !== publisher);
const [primary, alternate, funder] = keys;
assert.ok(funder);
const agent = Ed25519Keypair.generate();
const addr = k => k.toSuiAddress();
const balance = async k => BigInt((await client.getBalance({ owner: addr(k) })).balance.balance);
assert.equal(await balance(agent), 0n);
console.log('Genesis sponsors ready', keys.length);
const rows = [];
const vectors = JSON.parse(readFileSync(new URL('../interop/vectors.json', import.meta.url)));
const gas = (label, payer, used) => {
  const { computationCost: compute, storageCost: storage, storageRebate: rebate,
    nonRefundableStorageFee: retained } = used;
  const net = Number(compute) + Number(storage) - Number(rebate);
  assert.ok(Number.isSafeInteger(net));
  rows.push([label, payer, +compute, +storage, +rebate, +retained, net]);
  return BigInt(net);
};
gas('publish-combined', 'publisher', publication.effects.gasUsed);

function transaction(sender, payer) {
  const tx = new Transaction();
  tx.setSender(addr(sender));
  tx.setGasOwner(addr(payer));
  tx.setGasBudget(50_000_000);
  return tx;
}

async function run(label, fn, args, payer = primary, sender = agent, prepared = null) {
  const tx = transaction(sender, payer);
  tx.moveCall({ target: pkg + '::cost::' + fn, arguments: args(tx) });
  const bytes = prepared ?? await tx.build({ client });
  const signatures = await Promise.all([...new Set([sender, payer])].map(async k =>
    (await k.signTransaction(bytes)).signature));
  const include = { effects: true, transaction: true, balanceChanges: true, objectTypes: true };
  const result = await client.executeTransaction({ transaction: bytes, signatures, include });
  const receipt = result[result.$kind];
  await client.waitForTransaction({ digest: receipt.digest });
  assert.equal(receipt.transaction.sender, addr(sender));
  assert.equal(receipt.transaction.gasData.owner, addr(payer));
  assert.equal(receipt.status.success, !prepared, label);
  if (prepared) assert.equal(receipt.status.error.MoveAbort.abortCode, '3');
  const role = payer === primary ? 'primary' : payer === alternate ? 'alternate' : 'funder';
  const net = gas(label, role, receipt.effects.gasUsed);
  const delta = receipt.balanceChanges.find(b => b.address === addr(payer));
  assert.equal(BigInt(delta?.amount ?? 0), -net - (fn === 'hold' ? principal : 0n));
  return receipt;
}

function created(receipt, name) {
  const items = receipt.effects.changedObjects.filter(o => o.idOperation === 'Created'
    && receipt.objectTypes[o.objectId] === pkg + '::cost::' + name);
  assert.equal(items.length, 1, name);
  return items[0].objectId;
}
async function fields(objectId, name) {
  const { object } = await client.getObject({ objectId, include: { json: true } });
  assert.equal(object.type, pkg + '::cost::' + name);
  assert.equal(object.objectId, objectId);
  assert.equal(object.owner.$kind, 'Shared');
  return object.json;
}
const pub = key => [...Buffer.from(key, 'base64url')];
const vec = (t, bytes) => t.pure.vector('u8', bytes);
const old = pub(vectors.caller), next = pub(vectors.operator);
for (const key of [primary, alternate, funder])
  await run('warm', 'warm', () => [], key, key);
const direct = created(await run('register', 'register', t => [vec(t, old)]), 'Binding');
const dir = created(await run('directory', 'directory', () => [], funder, funder), 'Directory');
const indexed = created(await run('indexed', 'indexed', t => [t.object(dir), vec(t, old)]), 'Binding');
assert.deepEqual((await fields(dir, 'Directory')).entries, [indexed]);
for (const [name, id] of [['direct', direct], ['indexed', indexed]]) {
  const before = await fields(id, 'Binding');
  assert.equal(before.controller, addr(agent));
  assert.equal(before.generation, '0');
  assert.deepEqual(pub(before.public_key), old);
  const pinned = obj => Buffer.from(obj.public_key, 'base64').toString('base64url');
  // Historical signatures only. No claim of current time validity or live DID control.
  const question = await unpack(vectors.request, pinned(before));
  const rotate = t => [t.object(id), t.pure.u64(0), vec(t, next)];
  // Prepare against generation zero on an independent gas coin, then race it.
  let stale;
  if (id === direct) {
    const tx = transaction(agent, alternate);
    tx.moveCall({ target: pkg + '::cost::rotate', arguments: rotate(tx) });
    stale = await tx.build({ client });
  }
  await run(name + '-rotation', 'rotate', rotate);
  if (id === direct) {
    const outdated = transaction(agent, primary);
    outdated.moveCall({ target: pkg + '::cost::rotate', arguments: rotate(outdated) });
    await assert.rejects(outdated.build({ client }), e => e.executionError?.MoveAbort?.abortCode === '3');
  }
  if (id === direct) await run('stale-rotation', 'rotate', rotate, alternate, agent, stale);
  const after = await fields(id, 'Binding');
  assert.equal(after.controller, addr(agent));
  assert.equal(after.generation, '1');
  assert.deepEqual(pub(after.public_key), next);
  await assert.rejects(unpack(vectors.request, pinned(after)));
  assert.equal((await unpack(vectors.full, pinned(after))).thid, question.id);
}
console.log('Binding and directory verified');
// A storage-only control for the two exact JWS bodies. No on-chain signature check.
for (const name of ['request', 'full']) {
  const bytes = [...Buffer.from(vectors[name])];
  const packet = created(await run('store-' + name, 'store', t => [vec(t, bytes)]), 'Packet');
  const { object } = await client.getObject({ objectId: packet, include: { json: true } });
  assert.deepEqual(pub(object.json.data), bytes);
  await run('remove-' + name, 'remove', t => [t.object(packet)], alternate);
}

// Funding is setup. The original sponsor signs no recovery transactions.
const principal = 1_000_000n;
const initial = await balance(funder);
const held = created(await run('hold', 'hold', t => {
  const [coin] = t.splitCoins(t.gas, [principal]);
  return [coin, t.object.clock()];
}, funder, funder), 'Refund');
const refund = await fields(held, 'Refund');
assert.equal(refund.recipient, addr(funder));
const locked = await balance(funder);
assert.equal(initial - locked, principal + BigInt(rows.at(-1).at(-1)));
const recover = t => [t.object(held), t.object.clock()];
async function waitForDue(refund) {
  for (let attempt = 0; attempt < 40; attempt++) {
    const { object } = await client.getObject({ objectId: '0x6', include: { json: true } });
    if (BigInt(object.json.timestamp_ms) >= BigInt(refund.due)) break;
    assert.ok(attempt < 39, 'chain clock did not reach deadline');
    await sleep(250);
  }
  assert.equal(await balance(agent), 0n);
}
const early = transaction(agent, alternate);
early.moveCall({ target: pkg + '::cost::recover', arguments: recover(early) });
await assert.rejects(early.build({ client }), e => e.executionError?.MoveAbort?.abortCode === '4');
await waitForDue(refund);
const unfunded = transaction(agent, agent);
unfunded.moveCall({ target: pkg + '::cost::recover', arguments: recover(unfunded) });
await assert.rejects(unfunded.build({ client }), /gas|balance|funds/i);
assert.deepEqual(await fields(held, 'Refund'), refund);
await run('recover', 'recover', recover, alternate);
assert.equal(await balance(funder), locked + principal);
assert.equal(await balance(agent), 0n);
// A funded stranger can also submit a separate refund without a sponsor.
const second = created(await run('hold-again', 'hold', t => {
  const [coin] = t.splitCoins(t.gas, [principal]);
  return [coin, t.object.clock()];
}, funder, funder), 'Refund');
const lockedAgain = await balance(funder);
await waitForDue(await fields(second, 'Refund'));
await run('recover-self', 'recover', t => [t.object(second), t.object.clock()], alternate, alternate);
assert.equal(await balance(funder), lockedAgain + principal);
const totals = new Map(rows.map(row => [row[0], row.at(-1)]));
assert.ok(totals.get('indexed') > totals.get('register'));
assert.ok(totals.get('stale-rotation') > 0);
assert.equal(totals.get('recover'), totals.get('recover-self'));
console.log('Unfunded recovery blocked, alternate sponsor returned exact principal');
console.log('action,payer,computation,storage,rebate,nonrefundable,net');
for (const row of rows) console.log(row.join(','));
