// One packet per process, private working directory supplied by the trial.
import { createPrivateKey, createPublicKey, generateKeyPairSync, randomBytes, randomUUID } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { isDeepStrictEqual as equal } from 'node:util';
import { CompactSign, GeneralSign, compactVerify, generalVerify } from 'jose';

const c = JSON.parse(readFileSync(0, 'utf8'));
const { action, mode, peer, realm, now } = c;
const sdk = process.argv.includes('--external') && mode === 'did'
  ? await import('../interop/codec.mjs') : null;
const jwt = mode === 'jwt';
const discovery = 'https://didcomm.org/discover-features/2.0/';
const echo = 'https://example.invalid/echo/1.0';
const queries = [{ 'feature-type': 'protocol', match: 'https://example.invalid/*' }];
const disclosure = { 'feature-type': 'protocol', id: echo };
const header = jwt ? { alg: 'Ed25519', typ: 'stillchord-fs0+jwt' }
                   : { alg: 'EdDSA', typ: 'application/didcomm-signed+json' };
const id = () => randomBytes(16).toString('base64url');
const fail = (reason = 'format') => { throw new Error(reason); };
function check(ok, reason) { if (!ok) fail(reason); }
function bytes(value, n) {
  const raw = Buffer.from(value, 'base64url');
  check(raw.toString('base64url') === value && (!n || raw.length === n));
  return raw;
}
const did = k => 'did:example:' + bytes(k, 32).toString('hex');
const kid = k => ({ kid: did(k) + '#key-1' });
const exact = (obj, keys) => check(equal(Object.keys(obj).sort(), keys.split(' ').sort()));

function parse(raw) {
  const text = typeof raw === 'string' ? raw : new TextDecoder('utf-8', {fatal: true}).decode(raw);
  const value = JSON.parse(text);
  // JSON.parse keeps the last value. Scan valid JSON for repeated decoded keys.
  const stack = [];
  for (const [token] of text.matchAll(/"(?:\\.|[^"\\])*"\s*:?|[{}]/g)) {
    if (token === '{') stack.push(new Set());
    else if (token === '}') stack.pop();
    else if (token.endsWith(':')) {
      const name = JSON.parse(token.slice(0, -1));
      check(!stack.at(-1).has(name));
      stack.at(-1).add(name);
    }
  }
  return value;
}

async function send(key, me, target, ident, exp, op, body, ref) {
  let object;
  if (jwt) {
    object = { iss: me, aud: target, iat: now, exp, jti: ident, realm, op, body };
    if (ref) object.reply_to = ref;
  } else {
    const hello = op === 'hello';
    const uri = op === 'example.echo' ? echo : 'https://example.invalid/unknown';
    const type = hello ? discovery + (ref ? 'disclose' : 'queries') : uri + (ref ? '/reply' : '/request');
    object = { id: ident, type, typ: 'application/didcomm-plain+json', from: did(me), to: [did(target)],
      created_time: now, expires_time: exp, realm,
      body: hello ? (ref ? { disclosures: body.map(() => disclosure) } : { queries }) : { text: body } };
    if (ref) object.thid = ref;
  }
  // Use the original signer only to inject JSON with duplicate fields.
  if (sdk && !c.duplicate) return sdk.pack(object, key);
  let data = JSON.stringify(object);
  if (c.duplicate) data = '{"realm":"old",' + data.slice(1);
  if (jwt) return new CompactSign(Buffer.from(data)).setProtectedHeader(header).sign(key);
  const signed = new GeneralSign(Buffer.from(data));
  signed.addSignature(key).setProtectedHeader(header).setUnprotectedHeader(kid(me));
  return JSON.stringify(await signed.sign());
}

async function read(me) {
  const { wire } = c;
  check(Buffer.byteLength(wire) <= 4096);
  const key = createPublicKey({ format: 'jwk', key: { kty: 'OKP', crv: 'Ed25519', x: peer } });
  const opts = { algorithms: [header.alg] };
  let packet, h, data, sig;
  if (jwt) {
    const parts = wire.split('.');
    check(parts.length === 3);
    [h, data, sig] = parts;
  } else {
    packet = parse(wire);
    exact(packet, 'payload signatures');
    check(Array.isArray(packet.signatures) && packet.signatures.length === 1);
    const item = packet.signatures[0];
    exact(item, 'protected header signature');
    check(equal(item.header, kid(peer)), 'peer');
    [h, data, sig] = [item.protected, packet.payload, item.signature];
  }
  check(equal(parse(bytes(h)), header));
  bytes(sig, 64);
  const m = parse(bytes(data));
  if (sdk) {
    const decoded = await sdk.unpack(wire, peer).catch(() => fail('signature'));
    check(equal(decoded, m), 'binding');
  } else {
    await (jwt ? compactVerify(wire, key, opts) : generalVerify(packet, key, opts))
      .catch(() => fail('signature'));
  }
  const ref = jwt ? m.reply_to : m.thid;
  if (ref !== undefined) bytes(ref, 16);
  let ident, start, end, op, body;
  if (jwt) {
    exact(m, 'iss aud iat exp jti realm op body' + (ref ? ' reply_to' : ''));
    check(m.iss === peer && m.aud === me, 'binding');
    ({ jti: ident, iat: start, exp: end, op, body } = m);
    if (op === 'hello') check(ref ? equal(body, []) || equal(body, ['example.echo']) : body === null);
  } else {
    exact(m, 'id type typ from to created_time expires_time realm body' + (ref ? ' thid' : ''));
    check(m.typ === 'application/didcomm-plain+json' && m.from === did(peer) && equal(m.to, [did(me)]), 'binding');
    ({ id: ident, created_time: start, expires_time: end } = m);
    if (m.type === discovery + (ref ? 'disclose' : 'queries')) {
      op = 'hello';
      if (ref) {
        check(equal(m.body, { disclosures: [] }) || equal(m.body, { disclosures: [disclosure] }));
        body = m.body.disclosures.map(() => 'example.echo');
      } else {
        check(equal(m.body, { queries }));
        body = null;
      }
    } else {
      check(m.type === echo + (ref ? '/reply' : '/request'), 'unsupported');
      exact(m.body, 'text');
      op = 'example.echo';
      body = m.body.text;
    }
  }
  bytes(ident, 16);
  check(ref !== ident);
  check(m.realm === realm, 'binding');
  check([start, end].every(Number.isSafeInteger) && 0 <= start && start <= now && now < end && end <= start + 300, 'time');
  check(op === 'hello' || op === 'example.echo', 'unsupported');
  if (op === 'example.echo') check(typeof body === 'string');
  return { ident, ref, op, end, body };
}

async function exchange(db, key, me) {
  const scope = JSON.stringify([realm, peer, me, mode]);
  if (action === 'issue') {
    const ident = c.id ?? id(), op = c.op ?? 'hello', exp = c.exp ?? now + 60;
    if (!c.fault) db.prepare('INSERT INTO pending VALUES (?,?,?,?)').run(scope, ident, exp, op);
    return { id: ident, wire: await send(key, me, c.target ?? peer, ident, exp, op, op === 'hello' ? null : 'hello') };
  }
  const { ident, ref, op, end, body } = await read(me);
  check(Boolean(ref) === (action === 'accept'), 'direction');
  if (ref) check(ref === c.expected, 'correlation');
  const old = db.prepare('SELECT * FROM seen WHERE scope=? AND id=?').get(scope, ident);
  if (old) {
    check(old.packet === c.wire, 'conflict');
    return { status: 'retry', wire: old.answer };
  }
  let answer = null;
  if (ref) {
    const row = db.prepare('SELECT * FROM pending WHERE scope=? AND id=?').get(scope, ref);
    check(row && row.op === op && end <= row.exp, 'pending');
    db.prepare('DELETE FROM pending WHERE scope=? AND id=?').run(scope, ref);
  } else {
    const result = op === 'hello' ? (c.empty ? [] : ['example.echo']) : body;
    answer = await send(key, me, peer, id(), end, op, result, c.ref ?? ident);
  }
  db.prepare('INSERT INTO seen VALUES (?,?,?,?)').run(scope, ident, c.wire, answer);
  return { status: 'accepted', wire: answer, body };
}

function a2a() {
  const iface = { url: c.url, protocolBinding: 'HTTP+JSON', protocolVersion: '1.0' };
  if (action === 'card') return { wire: JSON.stringify({
    name: 'Echo', description: 'Echo text', version: '1.0.0', supportedInterfaces: [iface], capabilities: {},
    defaultInputModes: ['text/plain'], defaultOutputModes: ['text/plain'],
    skills: [{ id: 'example.echo', name: 'Echo', description: 'Echo text', tags: ['echo'] }]
  }) };
  let text = 'hello';
  if (action === 'issue') {
    const card = parse(c.card);
    check(equal(card.supportedInterfaces[0], iface) && card.skills[0].id === 'example.echo');
  } else {
    const { message } = parse(c.wire);
    check(message.role === (action === 'accept' ? 'ROLE_AGENT' : 'ROLE_USER'));
    text = message.parts[0].text;
    if (action === 'accept') return { body: text };
  }
  return { wire: JSON.stringify({ message: {
    messageId: randomUUID(), role: action === 'issue' ? 'ROLE_USER' : 'ROLE_AGENT', parts: [{ text }]
  } }) };
}

async function main() {
  if (mode === 'a2a') return a2a();
  if (action === 'init') {
    const { privateKey, publicKey } = generateKeyPairSync('ed25519');
    writeFileSync('seed', privateKey.export({ type: 'pkcs8', format: 'der' }), { flag: 'wx', mode: 0o600 });
    const state = new DatabaseSync('state');
    state.exec(`CREATE TABLE seen(scope,id,packet,answer,PRIMARY KEY(scope,id));
      CREATE TABLE pending(scope,id,exp,op,PRIMARY KEY(scope,id));
      CREATE TABLE clock(last INTEGER);
      INSERT INTO clock VALUES(0)`);
    state.close();
    return { key: publicKey.export({ format: 'jwk' }).x };
  }
  const key = createPrivateKey({ key: readFileSync('seed'), type: 'pkcs8', format: 'der' });
  const me = createPublicKey(key).export({ format: 'jwk' }).x;
  check(me !== peer);
  check(existsSync('state'), 'missing-state');
  const db = new DatabaseSync('state');
  try {
    db.exec('PRAGMA busy_timeout=5000; BEGIN IMMEDIATE');
    check(now >= db.prepare('SELECT last FROM clock').get().last, 'time');
    const result = await exchange(db, key, me);
    db.prepare('UPDATE clock SET last=?').run(now);
    if (c.crashBeforeCommit) process.exit(77);
    db.exec('COMMIT');
    return result;
  } finally {
    db.close();
  }
}

try {
  console.log(JSON.stringify(await main()));
} catch (err) {
  if (err instanceof SyntaxError || err instanceof TypeError) console.log('{"error":"format"}');
  else if (['missing-state','format','signature','peer','binding','time','pending','correlation','unsupported','conflict','direction'].includes(err.message))
    console.log(JSON.stringify({ error: err.message }));
  else throw err;
}
