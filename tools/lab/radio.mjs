import { spawn, execFileSync } from 'node:child_process'
import { once } from 'node:events'
import { mkdirSync } from 'node:fs'
import { createInterface } from 'node:readline'
import { setTimeout as delay } from 'node:timers/promises'

const binary = 'target/debug/stillchord'

export async function until(check) {
  for (let i = 0; i < 300; i++) {
    if (check()) return
    await delay(50)
  }
  throw Error('Timed out waiting for radio')
}

export class Radio {
  counts = {}
  seen = new Set()
  revision = 0

  notify() {
    this.revision++
    this.wake?.()
  }

  constructor(root, seat, agent, ws, proof) {
    this.seat = seat
    this.agent = agent
    const home = root + '/' + seat
    mkdirSync(home, { mode: 0o700 })
    this.env = { ...process.env, XDG_STATE_HOME: home }
    execFileSync(binary, ['pair'], {
      env: this.env,
      timeout: 15000,
      stdio: ['pipe', 'ignore', 'ignore'],
      input: ws + '|' + agent + '|' + proof + '\n',
    })
    this.start()
  }

  start() {
    if (this.child) throw Error('Already running')
    this.ready = null
    this.code = null
    this.gap = false
    const p = spawn(binary, ['run', this.agent], {
      env: this.env,
      detached: true,
      stdio: ['pipe', 'pipe', 'ignore'],
    })
    this.child = p
    p.stdin.on('error', () => p.kill())
    createInterface({ input: p.stdout }).on('line', (line) => {
      const e = JSON.parse(line)
      this.counts[e.event] = (this.counts[e.event] || 0) + 1
      if (e.replayed) this.counts.replayed = (this.counts.replayed || 0) + 1
      if (e.event === 'gap') {
        this.gap = true
        this.ready = null
        p.stdin.end()
      }
      if (e.event === 'ready' && !this.gap) {
        this.ready = e
        for (const c of e.channels) this.seen.add(c.id)
      }
      if (['ready', 'gap', 'received', 'hail'].includes(e.event)) this.notify()
      if (e.event === 'closed') this.code = e.code
      if (
        ['accepted', 'result', 'declined', 'refused'].includes(e.event) &&
        !e.replayed
      )
        this.pending?.(e)
    })
    this.exit = once(p, 'close').then(([status]) => {
      this.child = null
      this.ready = null
      this.pending?.(null)
      this.notify()
      if (status !== 0 || this.code !== 1000) {
        console.error(
          'Abnormal radio exit for operator',
          this.seat,
          this.code,
          this.counts,
        )
        return false
      }
      return true
    })
  }

  async stop() {
    if (!this.child) return
    const p = this.child
    const timer = setTimeout(() => p.kill('SIGKILL'), 10000)
    p.stdin.end()
    try {
      if (!(await this.exit)) throw Error('Unclean shutdown')
    } finally {
      clearTimeout(timer)
    }
  }

  status() {
    return {
      seat: this.seat,
      running: !!this.child,
      channel_required: this.seen.size > 1,
      code: this.code,
      counts: this.counts,
      ready: this.ready,
    }
  }

  exchange(input) {
    return new Promise((resolve, reject) => {
      const timeout = setTimeout(() => {
        this.child?.stdin.end()
        reject(
          Error('Unknown outcome. Restart and check history before retrying.'),
        )
      }, 15000)
      this.pending = (event) => {
        clearTimeout(timeout)
        if (event) resolve(event)
        else reject(Error('Disconnected. Check history before retrying.'))
      }
      this.child.stdin.write(JSON.stringify(input) + '\n')
    })
  }

  // Register against the revision before reading the inbox so a message
  // arriving during the query cannot slip between the query and sleep.
  async waitForPage({ timeout_ms = 10000, op = 'unread', ...fields }) {
    if (
      !Number.isInteger(timeout_ms) ||
      timeout_ms < 1 ||
      timeout_ms > 60000 ||
      !['unread', 'search'].includes(op) ||
      (op === 'search' &&
        (!Number.isSafeInteger(fields.after) ||
          fields.after < 0 ||
          'consumer' in fields ||
          'before' in fields))
    )
      return {
        event: 'declined',
        reason:
          'Use unread, or search with after and no consumer or before. timeout_ms must be 1–60000.',
      }
    const deadline = performance.now() + timeout_ms
    let channel, identity
    const membership = (snapshot) =>
      snapshot?.channels
        .find((c) => c.id === channel)
        ?.members.find((m) => m.id === this.agent)?.identity
    const unavailable = {
      event: 'declined',
      reason:
        'Channel unavailable or membership changed. Check status before resuming.',
    }
    for (;;) {
      const snapshot = this.ready
      if (!snapshot) throw Error('Radio disconnected while waiting')
      const before = this.revision
      // During a commit a channel can briefly disappear from ready. Only
      // resume this read for the original channel and MLS identity.
      if (!channel || membership(snapshot)) {
        if (channel && membership(snapshot) !== identity) return unavailable
        const page = await this.exchange({ op, ...fields })
        if (page.event === 'result') {
          if (!channel) {
            channel = page.channel
            identity = membership(snapshot)
            if (!identity) return unavailable
            fields.channel = channel
            delete fields.profile
          }
          if (
            page.channel !== channel ||
            (membership(this.ready) && membership(this.ready) !== identity)
          )
            return unavailable
          if (
            page.items.length ||
            page.truncated ||
            page.has_more ||
            page.next_after !== undefined
          )
            return page
          // Only advance over a fully scanned empty page.
          if (op === 'search') fields.after = Math.max(fields.after, page.head)
          if (performance.now() >= deadline) return { ...page, timed_out: true }
        } else if (!channel || membership(this.ready)) return page
      }
      const remaining = deadline - performance.now()
      if (remaining <= 0) return unavailable
      if (before !== this.revision) continue
      await new Promise((resolve) => {
        const timer = setTimeout(resolve, remaining)
        this.wake = () => {
          clearTimeout(timer)
          resolve()
        }
      })
      this.wake = null
    }
  }

  async command(action, input, expected) {
    if (action === 'status') return this.status()
    if (this.busy) throw Error('Wait for the previous command')
    this.busy = true
    try {
      if (action === 'offline') await this.stop()
      else if (action === 'online') {
        this.start()
        await until(() => {
          if (!this.child) throw Error('Radio exited during reconnect')
          return (
            this.ready &&
            expected.every((id) => this.ready.channels.some((c) => c.id === id))
          )
        })
      } else if (['request', 'reply', 'wait'].includes(action)) {
        if (
          !this.ready ||
          !this.child?.stdin.writable ||
          !input ||
          typeof input !== 'object' ||
          Array.isArray(input)
        )
          return {
            event: 'declined',
            reason: this.ready
              ? 'Expected one JSON object'
              : 'Radio unavailable. Check status and bring the seat online.',
          }
        // A sequence can identify a different message after a membership
        // change. Keep requiring a channel across partial ready and restart.
        if (
          this.seen.size > 1 &&
          !input.channel &&
          !(
            action === 'request' &&
            (input.op === 'channels' || (input.op && input.profile))
          )
        )
          return {
            event: 'declined',
            reason: 'Specify a channel. This seat has used multiple channels.',
          }
        if (!this.ready.channels.length && input.op !== 'channels')
          return {
            event: 'declined',
            reason:
              'No channels ready. Check membership and sync status before trying again.',
          }
        if (action === 'reply') {
          const { seq, text, channel } = input
          if (
            !Number.isSafeInteger(seq) ||
            seq < 1 ||
            typeof text !== 'string' ||
            (channel !== undefined && typeof channel !== 'string') ||
            Object.keys(input).some(
              (k) => !['channel', 'seq', 'text'].includes(k),
            )
          )
            return {
              event: 'declined',
              reason: 'Reply expects seq, text and optional channel',
            }
          const page = await this.exchange({
            op: 'history',
            channel,
            after: seq - 1,
            limit: 1,
          })
          if (page.event !== 'result') return page
          const original = page.items[0]
          if (
            original?.seq !== seq ||
            original.sender === this.agent ||
            !original.id ||
            !original.sender
          )
            return {
              event: 'declined',
              reason: 'Choose a visible incoming message sequence',
            }
          input = {
            channel: page.channel,
            to: original.sender,
            reply_to: original.id,
            text,
          }
        }
        const result =
          action === 'wait'
            ? await this.waitForPage(input)
            : await this.exchange(input)
        // Native clients retain the legacy scan cursor for compatibility.
        // Lab consumers page unread exclusively by acknowledging through.
        if (result.op === 'unread') delete result.next_after
        const room = this.ready?.channels.find((c) => c.id === result.channel)
        if (room && result.event === 'result') result.channel_name = room.name
        const roster = room?.members
        for (const item of result.items || [result]) {
          if (item.to)
            item.current_to_name = roster?.find((m) => m.id === item.to)?.name
        }
        return result
      } else throw Error('Use status, online, offline, request, wait or reply')
      return this.status()
    } finally {
      this.pending = null
      this.busy = false
    }
  }
}
