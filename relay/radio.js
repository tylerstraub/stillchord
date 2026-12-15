// Managed radio messages. Apply membership changes to the current
// channel only. Operations owns socket replies and atomic history writes.
import { pending, requireThat } from './directory.js'

export const binary = (v, n) =>
  typeof v === 'string' &&
  v.length > 0 &&
  v.length <= n &&
  /^[a-zA-Z0-9_-]+$/.test(v)
const key = (v) => binary(v, 43) && v.length === 43

// A stale moderator commit requests a fresh snapshot. The caller rejects
// unexpected operations and appends successful commits to channel history.
export function applyMembership(channel, sender, msg) {
  let commit
  const mod = channel.moderator === sender.id
  if (msg.type === 'created' && mod && !channel.offer) {
    requireThat(
      binary(msg.offer.room, 22) &&
        msg.offer.room.length === 22 &&
        key(msg.offer.moderator),
    )
    channel.offer = { room: msg.offer.room, moderator: msg.offer.moderator }
    sender.identity = channel.offer.moderator
    sender.installed = 0
    sender.stage = 'active'
  } else if (msg.type === 'card' && sender.stage === 'pairing') {
    requireThat(
      msg.profile === sender.profile &&
        key(msg.card.identity) &&
        !channel.members.some(
          (m) =>
            m.identity === msg.card.identity ||
            m.card?.identity === msg.card.identity,
        ) &&
        binary(msg.card.package, 4096),
    )
    sender.card = { identity: msg.card.identity, package: msg.card.package }
    sender.stage = 'queued'
  } else if (msg.type === 'commit' && mod) {
    const job = pending(channel),
      update = msg.update
    if (
      !job ||
      job.id !== msg.target ||
      job.profile !== msg.profile ||
      update.epoch !== channel.epoch + 1
    )
      return { resync: true }
    requireThat(binary(update.frame, 21846))
    if (job.stage === 'adding') {
      requireThat(binary(update.welcome, 32000))
      job.welcome = update.welcome
      job.joined = update.epoch
      job.start = (channel.head || 0) + 1
      job.stage = 'active'
      job.identity = job.card.identity
      delete job.card
    } else channel.members = channel.members.filter((member) => member !== job)
    channel.epoch = update.epoch
    sender.installed = channel.epoch
    commit = {
      type: 'commit',
      channel: channel.id,
      epoch: channel.epoch,
      identity: sender.identity,
      sender: sender.id,
      frame: update.frame,
    }
  } else if (
    msg.type === 'installed' &&
    sender.stage === 'active' &&
    sender.identity === msg.identity &&
    msg.epoch === channel.epoch
  ) {
    sender.installed = channel.epoch
    delete sender.welcome
  } else return
  if (!pending(channel)) {
    const next = channel.members.find((member) => member.stage === 'queued')
    if (next) next.stage = 'adding'
  }
  return { commit }
}
