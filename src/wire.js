// Browser and Node share these stateless checks. No network, identity lookup or action dispatch.
const utf8 = new TextEncoder()
const text = new TextDecoder('utf-8', {fatal:true, ignoreBOM:true})
export const base = 'https://example.invalid/'
export const discovery = 'https://didcomm.org/discover-features/2.0/'
const header = {typ:'application/didcomm-signed+json', alg:'EdDSA'}
const valid = (ok, why = 'Malformed envelope') => { if (!ok) throw Error(why) }
export const encode = raw => btoa(String.fromCharCode(...raw)).replaceAll('+','-').replaceAll('/','_').replace(/=+$/, '')
const json = obj => encode(utf8.encode(JSON.stringify(obj)))
export const fresh = () => encode(crypto.getRandomValues(new Uint8Array(16)))

function bytes(s, length) {
  valid(typeof s === 'string' && /^[\w-]+$/.test(s))
  const data = Uint8Array.from(atob(s.replaceAll('-','+').replaceAll('_','/')), c => c.charCodeAt(0))
  valid(encode(data) === s && (!length || data.length === length))
  return data
}
export const did = key => 'did:example:' + [...bytes(key,32)].map(n => n.toString(16).padStart(2,'0')).join('')

function parse(s) {
  // Wire times use integer tokens. Reject rounding, exponent and fractional aliases before conversion.
  for (const [token] of s.matchAll(/"(?:\\.|[^"\\])*"|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/g)) {
    if (!token.startsWith('"')) valid(/^\d+$/.test(token))
  }
  const value = JSON.parse(s)
  // First check grammar, then compare decoded keys in each object before using any values.
  const stack = []
  for (const [token] of s.matchAll(/"(?:\\.|[^"\\])*"\s*:?|[{}]/g)) {
    if (token === '{') stack.push(new Set())
    else if (token === '}') stack.pop()
    else if (token.endsWith(':')) {
      const name = JSON.parse(token.slice(0,-1))
      valid(!stack.at(-1).has(name))
      stack.at(-1).add(name)
    }
  }
  return value
}
function same(a,b) {
  if (a === b) return true
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object' || Array.isArray(a) !== Array.isArray(b)) return false
  return Object.keys(a).length === Object.keys(b).length &&
    Object.keys(b).every(k => Object.hasOwn(a,k) && same(a[k],b[k]))
}
export async function sign(message, privateKey) {
  const protectedPart = json(header), payload = json(message)
  const raw = await crypto.subtle.sign('Ed25519', privateKey, utf8.encode(protectedPart + '.' + payload))
  return JSON.stringify({payload, signatures:[{protected:protectedPart, header:{kid:message.from+'#key-1'},
    signature:encode(new Uint8Array(raw))}]})
}

export async function authenticate(c, type) {
  valid(utf8.encode(c.wire).length <= 4096)
  const env = parse(c.wire)
  const {protected:h, signature:s} = env.signatures[0]
  const p = env.payload, src = did(c.sender), dst = did(c.recipient)
  valid(src !== dst && same(env,{payload:p, signatures:[{protected:h, signature:s, header:{kid:src+'#key-1'}}]}),
    'Unexpected signing key')
  valid(same(parse(text.decode(bytes(h))),header))
  const key = await crypto.subtle.importKey('raw', bytes(c.sender,32), 'Ed25519', false, ['verify'])
  valid(await crypto.subtle.verify('Ed25519', key, bytes(s,64), utf8.encode(h + '.' + p)), 'Signature mismatch')
  const m = parse(text.decode(bytes(p)))
  bytes(m.id,16)
  const {created_time:start, expires_time:end} = m
  valid([start,end,c.now].every(Number.isSafeInteger) && 0 <= start && start <= c.now && c.now < end &&
    end <= start + 300, 'Outside validity window')
  valid(typeof c.realm === 'string' && /^[a-z0-9][a-z0-9._-]{0,63}$/.test(c.realm))
  const expected = {id:m.id, typ:'application/didcomm-plain+json', type, from:src, to:[dst],
    created_time:start, expires_time:end, realm:c.realm, body:m.body}
  if (c.expected !== undefined) {
    bytes(c.expected,16)
    valid(Number.isSafeInteger(c.deadline) && m.id !== c.expected && m.thid === c.expected && end <= c.deadline, 'Wrong request or deadline')
    expected.thid = c.expected
  }
  valid(same(m, expected) && Object.hasOwn(m,'body'), 'Contact or message changed')
  return m
}

export async function verify(c, family = 'echo') {
  const reply = c.kind === 'disclose'
  valid((reply || c.kind === 'queries') && reply === (c.expected !== undefined))
  const m = await authenticate(c, discovery + c.kind)
  if (!reply) {
    valid(same(m.body, {queries:[{'feature-type':'protocol',match:base+'*'}]}))
    return []
  }
  if (same(m.body, {disclosures:[]})) return []
  const id = base + family + '/1.0'
  valid(same(m.body, {disclosures:[{'feature-type':'protocol',id}]}))
  return [id]
}
