// One packet per process, private working directory supplied by the trial.
import { createPrivateKey, createPublicKey, generateKeyPairSync } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { base, did, discovery, fresh, sign, verify } from '../src/wire.js';

const c = JSON.parse(readFileSync(0, 'utf8'));
const { action, peer, realm, now } = c;
function check(ok, reason = 'format') { if (!ok) throw Error(reason); }

async function send(key, me, id, end, ref) {
  const body = ref
    ? { disclosures: c.empty ? [] : [{ 'feature-type': 'protocol', id: base + 'echo/1.0' }] }
    : { queries: [{ 'feature-type': 'protocol', match: base + '*' }] };
  return sign({ id, typ: 'application/didcomm-plain+json', type: discovery + (ref ? 'disclose' : 'queries'),
    from: did(me), to: [did(peer)], created_time: now, expires_time: end, realm, body,
    ...(ref ? { thid: ref } : {}) }, key);
}

async function exchange(db, key, me) {
  const scope = JSON.stringify([realm, peer, me, 'discovery']);
  if (action === 'issue') {
    const id = fresh(), exp = now + 60;
    const wire = await send(key, me, id, exp);
    db.prepare('INSERT INTO pending VALUES (?,?,?,?)').run(scope, id, exp, wire);
    return { id, wire };
  }
  check(action === 'answer' || action === 'accept');
  const context = { wire: c.wire, sender: peer, recipient: me, realm, now, kind: 'queries' };
  if (action === 'accept') {
    const row = db.prepare('SELECT exp FROM pending WHERE scope=? AND id=?').get(scope, c.expected);
    check(row, 'pending');
    Object.assign(context, { kind: 'disclose', expected: c.expected, deadline: row.exp });
  }
  let protocols;
  try { protocols = await verify(context); } catch { throw Error('format'); }
  const msg = JSON.parse(Buffer.from(JSON.parse(c.wire).payload, 'base64url'));
  const old = db.prepare('SELECT * FROM seen WHERE scope=? AND id=?').get(scope, msg.id);
  if (old) {
    check(old.packet === c.wire, 'conflict');
    return { status: 'retry', wire: old.answer };
  }
  let answer = null;
  if (action === 'accept') {
    db.prepare('DELETE FROM pending WHERE scope=? AND id=?').run(scope, c.expected);
  } else {
    answer = await send(key, me, fresh(), msg.expires_time, msg.id);
  }
  db.prepare('INSERT INTO seen VALUES (?,?,?,?)').run(scope, msg.id, c.wire, answer);
  return { status: 'accepted', wire: answer, protocols };
}

async function main() {
  if (action === 'init') {
    const { privateKey, publicKey } = generateKeyPairSync('ed25519');
    writeFileSync('seed', privateKey.export({ type: 'pkcs8', format: 'der' }), { flag: 'wx', mode: 0o600 });
    const state = new DatabaseSync('state');
    state.exec(`CREATE TABLE seen(scope,id,packet,answer,PRIMARY KEY(scope,id));
      CREATE TABLE pending(scope,id,exp,wire,PRIMARY KEY(scope,id));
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
    const result = await exchange(db, await crypto.subtle.importKey('pkcs8', readFileSync('seed'), 'Ed25519', false, ['sign']), me);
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
