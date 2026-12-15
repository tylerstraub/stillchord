// All transformations start from serialized state. Never reuse a mutated
// cryptographic context after discarding a speculative journal transaction.
import * as mls from 'ts-mls'
import { randomBytes } from 'node:crypto'
import { decode } from './json.mjs'

const cipherSuite = await mls.getCiphersuiteImpl(
  'MLS_128_DHKEMX25519_AES128GCM_SHA256_Ed25519',
)
const b64 = (bytes) => Buffer.from(bytes).toString('base64url')
const pack = (encoder, value) => b64(mls.encode(encoder, value))
const json = (value) => new TextEncoder().encode(JSON.stringify(value))
const utf8 = new TextDecoder('utf-8', { fatal: true })
const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i
const token = (id) =>
  typeof id === 'string' &&
  id.length === 22 &&
  b64(Buffer.from(id, 'base64url')) === id
const message = (wire) => unpack(mls.mlsMessageDecoder, wire)

export function check(ok) {
  if (!ok) throw Error('Message or membership verification failed')
}

function unpack(decoder, encoded) {
  const bytes = new Uint8Array(Buffer.from(encoded, 'base64url'))
  const decoded = decoder(bytes, 0)
  check(b64(bytes) === encoded && decoded && decoded[1] === bytes.length)
  return decoded[0]
}

function principal(channel, { credential, signaturePublicKey }) {
  check(credential.credentialType === mls.defaultCredentialTypes.basic)
  const parts = decode(utf8.decode(credential.identity))
  check(
    Array.isArray(parts) &&
      parts.length === 6 &&
      b64(json(parts)) === b64(credential.identity),
  )
  const [domain, scope, role, id, profile, identity] = parts
  check(
    domain === 'stillchord/5' &&
      scope === channel &&
      role === 'character' &&
      typeof id === 'string' &&
      typeof profile === 'string' &&
      uuid.test(id) &&
      uuid.test(profile) &&
      identity === b64(signaturePublicKey) &&
      signaturePublicKey.length === 32,
  )
  return { id, profile, identity }
}

function context(channel) {
  return {
    cipherSuite,
    authService: {
      batchSize: 16,
      async validateCredentialBatch(batches) {
        for (const entry of batches.flat()) {
          principal(channel, entry)
          if (entry.oldCredential)
            check(
              b64(entry.oldCredential.signaturePublicKey) ===
                b64(entry.signaturePublicKey) &&
                b64(entry.oldCredential.credential.identity) ===
                  b64(entry.credential.identity),
            )
        }
        return { kind: 'ok' }
      },
    },
    clientConfig: {
      keyRetentionConfig: {
        ...mls.defaultKeyRetentionConfig,
        retainKeysForEpochs: 0,
        retainKeysForGenerations: 0,
      },
      lifetimeConfig: mls.defaultLifetimeConfig,
      keyPackageEqualityConfig: mls.defaultKeyPackageEqualityConfig,
      paddingConfig: mls.defaultPaddingConfig,
    },
  }
}

/** @typedef {{channel:string, profile:string, self:string, offer:{room:string,moderator:string}, identity:string, state?:string, epoch?:number, card?:object, privateKeys?:string}} Group */

function members(g, state) {
  check(
    b64(state.groupContext.groupId) === g.offer.room &&
      state.groupContext.cipherSuite === 1,
  )
  const roster = mls
    .getGroupMembers(state)
    .map((leaf) => principal(g.channel, leaf))
  check(
    principal(g.channel, mls.getLeafNodeAt(state, 0)).identity ===
      g.offer.moderator,
  )
  const own = principal(g.channel, mls.getOwnLeafNode(state))
  check(
    own.identity === g.identity &&
      own.id === g.self &&
      own.profile === g.profile,
  )
  for (const key of ['id', 'profile', 'identity'])
    check(new Set(roster.map((m) => m[key])).size === roster.length)
  return roster
}

function save(g, state) {
  members(g, state)
  const { card, privateKeys, ...base } = g
  return {
    ...base,
    state: pack(mls.clientStateEncoder, state),
    epoch: Number(state.groupContext.epoch),
  }
}

/** @param {Group} group */
export function verifyRoster(group, info) {
  const roster = members(group, unpack(mls.clientStateDecoder, group.state))
  check(
    group.epoch === info.epoch &&
      roster.length === info.members.length &&
      roster.every((a) =>
        info.members.some(
          (b) =>
            a.id === b.id &&
            a.profile === b.profile &&
            a.identity === b.identity,
        ),
      ),
  )
}

export async function enroll(channel, profile, self, offer) {
  const signatureKeyPair = await mls.generateSignatureKeyPair(cipherSuite)
  const identity = b64(signatureKeyPair.publicKey)
  const credential = {
    credentialType: mls.defaultCredentialTypes.basic,
    identity: json([
      'stillchord/5',
      channel,
      'character',
      self,
      profile,
      identity,
    ]),
  }
  const { publicPackage, privatePackage } = await mls.generateKeyPackageWithKey(
    {
      cipherSuite,
      credential,
      signatureKeyPair,
      extensions: [],
    },
  )
  const g = { channel, profile, self, identity, offer }
  if (offer) {
    check(token(offer.room))
    return {
      ...g,
      card: { identity, package: pack(mls.keyPackageEncoder, publicPackage) },
      privateKeys: pack(mls.privateKeyPackageEncoder, privatePackage),
    }
  }
  const groupId = randomBytes(16)
  g.offer = { room: b64(groupId), moderator: identity }
  return save(
    g,
    await mls.createGroup({
      context: context(channel),
      groupId,
      keyPackage: publicPackage,
      privateKeyPackage: privatePackage,
    }),
  )
}

export async function install(g, wire) {
  const frame = message(wire)
  check(!g.state && frame.wireformat === mls.wireformats.mls_welcome)
  return save(
    g,
    await mls.joinGroup({
      context: context(g.channel),
      welcome: frame.welcome,
      keyPackage: unpack(mls.keyPackageDecoder, g.card.package),
      privateKeys: unpack(mls.privateKeyPackageDecoder, g.privateKeys),
    }),
  )
}

export async function change(g, job) {
  check(g.identity === g.offer.moderator)
  const state = unpack(mls.clientStateDecoder, g.state)
  const ctx = context(g.channel)
  let proposal
  if (job.stage === 'adding') {
    const keyPackage = unpack(mls.keyPackageDecoder, job.card.package)
    const m = principal(g.channel, keyPackage.leafNode)
    check(
      m.id === job.id &&
        m.profile === job.profile &&
        m.identity === job.card.identity,
    )
    proposal = await mls.processKeyPackage({ context: ctx, state, keyPackage })
  } else {
    const i = state.ratchetTree.findIndex(
      (n) => n?.leaf && b64(n.leaf.signaturePublicKey) === job.identity,
    )
    check(job.stage === 'removing' && i > 0 && i % 2 === 0)
    const m = principal(g.channel, state.ratchetTree[i].leaf)
    check(m.id === job.id && m.profile === job.profile)
    proposal = {
      proposalType: mls.defaultProposalTypes.remove,
      remove: { removed: i / 2 },
    }
  }
  const result = await mls.createCommit({
    context: ctx,
    state,
    extraProposals: [proposal],
    ratchetTreeExtension: true,
    wireAsPublicMessage: false,
  })
  const update = {
    epoch: g.epoch + 1,
    frame: pack(mls.mlsMessageEncoder, result.commit),
  }
  if (result.welcome)
    update.welcome = pack(mls.mlsMessageEncoder, result.welcome)
  check(
    update.frame.length <= 21846 &&
      (!update.welcome || update.welcome.length <= 32000),
  )
  return { group: save(g, result.newState), update }
}

async function receive(g, wire) {
  const frame = message(wire)
  check(frame.wireformat === mls.wireformats.mls_private_message)
  const state = unpack(mls.clientStateDecoder, g.state)
  const result = await mls.processMessage({
    context: context(g.channel),
    state,
    message: frame,
    callback: (proposal) => {
      const allowed = [
        mls.defaultProposalTypes.add,
        mls.defaultProposalTypes.remove,
      ]
      return proposal.kind === 'commit' &&
        proposal.senderLeafIndex === 0 &&
        proposal.proposals.length === 1 &&
        allowed.includes(proposal.proposals[0].proposal.proposalType)
        ? 'accept'
        : 'reject'
    },
  })
  return { result, state }
}

export async function advance(g, entry) {
  check(entry.identity === g.offer.moderator && entry.epoch === g.epoch + 1)
  const { result, state } = await receive(g, entry.frame)
  check(
    result.kind === 'newState' &&
      result.actionTaken === 'accept' &&
      result.senderLeafIndex === 0,
  )
  check(principal(g.channel, mls.getLeafNodeAt(state, 0)).id === entry.sender)
  const group = save(g, result.newState)
  check(group.epoch === entry.epoch)
  return group
}

function payload(record, roster) {
  const { id, text, reply_to, attention, to } = record
  check(
    token(id) &&
      (reply_to === null || token(reply_to)) &&
      typeof attention === 'boolean' &&
      typeof text === 'string' &&
      text.trim() &&
      text.isWellFormed() &&
      Buffer.byteLength(text) <= 8192 &&
      Array.isArray(to) &&
      new Set(to).size === to.length &&
      to.every((id) => roster.some((m) => m.id === id)),
  )
  const value = { id, kind: to.length ? 'hail' : 'broadcast', text }
  if (to.length) value.to = to
  if (reply_to) value.reply_to = reply_to
  if (attention) value.attention = true
  const bytes = json(value)
  check(bytes.length <= 12288)
  return bytes
}

const aad = (g, profile, id) =>
  json(['stillchord/5', g.channel, g.epoch, profile, id])

/** @typedef {{id:string, channel:string, origin:'character', sender:string, to:string[], attention:boolean, reply_to:string|null, text:string}} Transmission */
/** @param {Group} g @param {Transmission} record */
export async function seal(g, record) {
  const state = unpack(mls.clientStateDecoder, g.state)
  const result = await mls.createApplicationMessage({
    context: context(g.channel),
    state,
    message: payload(record, members(g, state)),
    authenticatedData: aad(g, g.profile, record.id),
  })
  const frame = pack(mls.mlsMessageEncoder, result.message)
  check(frame.length <= 21846)
  return { group: save(g, result.newState), frame }
}

export async function open(g, entry) {
  check(entry.channel === g.channel && entry.epoch === g.epoch)
  const { result, state } = await receive(g, entry.frame)
  check(result.kind === 'applicationMessage')
  const sender = principal(
    g.channel,
    mls.getLeafNodeAt(state, result.senderLeafIndex),
  )
  check(
    sender.id === entry.sender &&
      sender.identity === entry.identity &&
      b64(result.aad) === b64(aad(g, sender.profile, entry.token)),
  )
  const data = decode(utf8.decode(result.message))
  const record = {
    id: data.id,
    channel: g.channel,
    origin: 'character',
    sender: sender.id,
    to: data.to ?? [],
    text: data.text,
    attention: data.attention ?? false,
    reply_to: data.reply_to ?? null,
  }
  // Require one canonical encoding. A malformed hail must never become a broadcast.
  check(
    record.id === entry.token &&
      b64(payload(record, members(g, state))) === b64(result.message),
  )
  return { record, group: save(g, result.newState) }
}
