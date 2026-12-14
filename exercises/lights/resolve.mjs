// Cold lookup. The trusted starting point is a chain, package and object tuple.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { SuiGrpcClient } from '@mysten/sui/grpc';

const [chain, pkg, id] = process.argv.slice(2);
const address = /^0x[0-9a-f]{64}$/;
assert.match(pkg, address);
assert.match(id, address);
const client = new SuiGrpcClient({ network: 'localnet', baseUrl: 'http://127.0.0.1:9000' });
assert.equal((await client.getChainIdentifier()).chainIdentifier, chain);
const { object } = await client.getObject({objectId:id, include:{json:true}});
assert.equal(object.type, pkg + '::contact::Contact');
assert.equal(object.objectId, id);
assert.equal(object.owner.$kind, 'Shared');
const {controller, generation, key_bytes, port, fingerprint} = object.json;
assert.match(controller, address);
assert.match(generation, /^(0|[1-9][0-9]*)$/);
const realm = createHash('sha256').update(JSON.stringify([chain,pkg,id,controller,generation])).digest('hex');
function octets(raw) {
  const value = Buffer.from(raw, 'base64');
  assert.equal(value.length, 32);
  return value;
}
assert.ok(Number.isInteger(+port) && +port > 0 && +port <= 65535);
console.log(JSON.stringify({ controller, generation, realm, port:+port,
  key:octets(key_bytes).toString('base64url'), pin:octets(fingerprint).toString('hex') }));
