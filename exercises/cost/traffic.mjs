// Local codec workload only. No transaction, RPC, transport or message delivery.
import { generateKeyPairSync, randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { pack, unpack } from '../interop/codec.mjs';

const fixture = JSON.parse(readFileSync(new URL('../interop/vectors.json', import.meta.url)));
const request = await unpack(fixture.request, fixture.caller);
const response = await unpack(fixture.full, fixture.operator);
const identity = () => {
  const { privateKey, publicKey } = generateKeyPairSync('ed25519');
  const x = publicKey.export({ format: 'jwk' }).x;
  return { privateKey, x, did: 'did:example:' + Buffer.from(x, 'base64url').toString('hex') };
};
const a = identity(), b = identity();
const id = () => randomBytes(16).toString('base64url');
let bytes = 0;
const count = 10000;
const begin = process.cpuUsage();
const start = performance.now();
for (let i = 0; i < count; i++) {
  const requestId = id();
  const first = await pack({ ...request, id: requestId, from: a.did, to: [b.did] }, a.privateKey);
  const q = await unpack(first, a.x);
  assert.deepEqual(q.to, [b.did]);
  const second = await pack({ ...response, id: id(), thid: q.id, from: b.did, to: [a.did] }, b.privateKey);
  const reply = await unpack(second, b.x);
  assert.equal(reply.thid, requestId);
  assert.deepEqual(reply.to, [a.did]);
  assert.deepEqual(reply.body, response.body);
  bytes += Buffer.byteLength(first) + Buffer.byteLength(second);
}
const cpu = process.cpuUsage(begin);
assert.equal(bytes, 1931 * count);
console.log({ count, bytes, wallMs: Math.round(performance.now() - start),
  cpuMs: Math.round((cpu.user + cpu.system) / 1000) });
