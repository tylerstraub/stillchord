// Experimental, inline ciphertext. The application supplies authenticated
// current directory entries. No shared group key or public mailbox.
import {
  CompactEncrypt,
  CompactSign,
  compactDecrypt,
  compactVerify,
  generateKeyPair,
  type CryptoKey,
} from 'jose'

export async function identity(id: string, generation: number, extractable = false) {
  const signing = await generateKeyPair('Ed25519', { extractable })
  const box = await generateKeyPair('ECDH-ES', { extractable })
  return { id, generation, signing, box }
}
export type Identity = Awaited<ReturnType<typeof identity>>
export interface Contact {
  id: string
  generation: number
  signing: { publicKey: CryptoKey }
  box: { publicKey: CryptoKey }
}
export interface Letter {
  network: string
  tenant: string
  thread: string
  id: string
  parent?: string
  issued: number
  expires: number
  kind: 'note' | 'ack' | 'quote'
  settlementAsset?: string
  body: string
}
const encoder = new TextEncoder()
const decoder = new TextDecoder('utf-8', { fatal: true })
const tag = 'stillchord.whisper.1'
const token = (s: unknown) => typeof s === 'string' && /^[a-z0-9._-]{1,64}$/.test(s)
const time = (n: number) => Number.isSafeInteger(n) && n >= 0
function payload(m: Letter, from: Contact, to: Contact) {
  const { network, tenant, thread, id, parent, issued, expires, kind, body } = m
  const { settlementAsset } = m
  if (
    (kind === 'quote' ? !token(settlementAsset) : settlementAsset !== undefined) ||
    ![network, tenant, thread, id, from.id, to.id].every(token) ||
    from.id === to.id ||
    ![from, to].every((k) => time(k.generation) && k.generation > 0) ||
    (parent !== undefined && !token(parent)) ||
    !time(issued) ||
    !time(expires) ||
    issued >= expires ||
    typeof body !== 'string' ||
    encoder.encode(body).length > 1024 ||
    !(
      (kind === 'note' && body.trim().length > 0) ||
      (kind === 'quote' && /^[1-9][0-9]{0,5}$/.test(body)) ||
      (kind === 'ack' && !!parent && body === '')
    )
  )
    throw Error('Malformed letter')
  return {
    network,
    tenant,
    thread,
    id,
    parent,
    issued,
    expires,
    kind,
    settlementAsset,
    body,
    sender: from.id,
    recipient: to.id,
    source: from.generation,
    target: to.generation,
  }
}
export async function seal(m: Letter, from: Identity, to: Contact) {
  const plain = JSON.stringify(payload(m, from, to))
  const encrypted = await new CompactEncrypt(encoder.encode(plain))
    .setProtectedHeader({ alg: 'ECDH-ES', enc: 'A256GCM', typ: tag })
    .encrypt(to.box.publicKey)
  return new CompactSign(encoder.encode(encrypted))
    .setProtectedHeader({ alg: 'Ed25519', typ: tag })
    .sign(from.signing.privateKey)
}
type Envelope = Awaited<ReturnType<typeof inspect>>
export async function inspect(wire: string, from: Contact, to: Identity) {
  if (wire.length > 32768) throw Error('Oversized packet')
  const signed = await compactVerify(wire, from.signing.publicKey, { algorithms: ['Ed25519'] })
  const box = await compactDecrypt(decoder.decode(signed.payload), to.box.privateKey, {
    keyManagementAlgorithms: ['ECDH-ES'],
    contentEncryptionAlgorithms: ['A256GCM'],
  })
  if (signed.protectedHeader.typ !== tag || box.protectedHeader.typ !== tag) throw Error('Wrong protocol')
  const plain = decoder.decode(box.plaintext)
  const result = payload(JSON.parse(plain), from, to)
  if (JSON.stringify(result) !== plain) throw Error('Mismatched envelope')
  const fingerprint = Array.from(
    new Uint8Array(await crypto.subtle.digest('SHA-256', new Uint8Array(signed.payload))),
  ).join('.')
  return Object.freeze({ ...result, fingerprint })
}

// Call only with an inspected message. Recheck both directory generations,
// time and replay state in the same transaction as recording delivery.
export interface Inbox {
  network: string
  tenant: string
  last: number
  members: Record<string, number>
  seen: Record<string, { thread: string; issued: number; fingerprint: string }>
}
export function admit(state: Inbox, now: number, m: Envelope, thread: string) {
  if (!time(now) || now < state.last) throw Error('Clock regression')
  state.last = now
  if (
    m.network !== state.network ||
    m.tenant !== state.tenant ||
    m.thread !== thread ||
    state.members[m.sender] !== m.source ||
    state.members[m.recipient] !== m.target
  )
    return 'untrusted'
  if (now < m.issued || now >= m.expires) return 'inactive'
  const key = JSON.stringify([m.sender, m.recipient, m.id])
  if (state.seen[key]) return state.seen[key].fingerprint === m.fingerprint ? 'duplicate' : 'conflict'
  if (m.parent) {
    const prior = state.seen[JSON.stringify([m.recipient, m.sender, m.parent])]
    if (prior?.thread !== thread || prior.issued > m.issued) return 'missing-parent'
  }
  state.seen[key] = { thread, issued: m.issued, fingerprint: m.fingerprint }
  return 'received'
}
