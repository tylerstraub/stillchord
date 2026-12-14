import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { unpack, pack } from './codec.mjs';

const v = JSON.parse(readFileSync(new URL('./vectors.json', import.meta.url)));
const did = key => 'did:example:' + Buffer.from(key, 'base64url').toString('hex');
const type = 'https://didcomm.org/discover-features/2.0/';
const q = await unpack(v.request, v.caller);
assert.deepEqual(q, {
  id: q.id, typ: 'application/didcomm-plain+json', type: type + 'queries',
  from: did(v.caller), to: [did(v.operator)], realm: v.realm,
  created_time: v.now, expires_time: v.now + 60,
  body: { queries: [{ 'feature-type': 'protocol', match: 'https://example.invalid/*' }] },
});
for (const name of ['full', 'empty']) {
  const r = await unpack(v[name], v.operator);
  const disclosures = name === 'empty' ? [] : [
    { 'feature-type': 'protocol', id: 'https://example.invalid/echo/1.0' },
  ];
  assert.deepEqual(r, { ...q, type: type + 'disclose', from: q.to[0], to: [q.from],
    thid: q.id, id: r.id, body: { disclosures } });
  assert.notEqual(r.id, q.id);
  await assert.rejects(unpack(v[name], v.caller));
}
await assert.rejects(unpack(JSON.stringify(q), v.caller));
const damaged = JSON.parse(v.request);
damaged.signatures[0].signature = Buffer.alloc(64).toString('base64url');
await assert.rejects(unpack(JSON.stringify(damaged), v.caller));

// Control: a valid signature alone leaves these policy decisions to the caller.
const { privateKey } = generateKeyPairSync('ed25519');
const { x } = privateKey.export({ format: 'jwk' });
for (const change of [{ created_time: 1, expires_time: 2 }, { realm: 'other' }, { to: [q.from] }]) {
  const message = { ...q, from: did(x), ...change };
  const wire = await pack(message, privateKey);
  for (let i = 0; i < 2; i++) assert.deepEqual(await unpack(wire, x), message);
}
console.log('Vectors verified. Signature checks alone accept replay, stale time, other realm and recipient.');
