import { isNotice, scopeKey, type Assembly, type Notice } from './notice.js'

// This adapter must resolve the current controller and canonical object together.
// A search hit or a caller-supplied publisher is insufficient.
export interface NoticeSource {
  // Undefined confirms absence. Throw on transport failure or uncertain freshness.
  current(scope: Assembly): Promise<{ controller: string, record: unknown } | undefined>
}

export interface NoticeWriter {
  publish(actor: string, record: unknown): Promise<void>
}

export class MemoryMarket implements NoticeSource {
  private record?: Notice
  private revision = 0
  private readonly key: string
  private controller: string

  constructor(scope: Assembly, controller: string) {
    this.key = scopeKey(scope)
    this.controller = controller
  }

  // Fixture administration only. Preserve the counter across ownership changes.
  transfer(next: string) {
    this.controller = next
    this.record = undefined
  }

  readonly writer: NoticeWriter = {
    publish: async (actor, record) => {
      if (!isNotice(record)) throw new Error('Invalid notice')
      if (scopeKey(record) !== this.key || actor !== this.controller || record.publisher !== actor)
        throw new Error('Unauthorized publication')
      if (record.revision <= this.revision) throw new Error('Stale revision')
      this.record = structuredClone(record)
      this.revision = record.revision
    }
  }

  // Expose only the read operation to consumers.
  readonly source: NoticeSource = { current: scope => this.current(scope) }

  async current(scope: Assembly) {
    if (scopeKey(scope) !== this.key || !this.record) return undefined
    return { controller: this.controller, record: structuredClone(this.record) }
  }
}

export class ReadOnlyNoticeClient {
  // Revisions belong to a scope, even when the publisher changes.
  private latest = new Map<string, { revision: number, content: string | null, alerted: boolean }>()
  // An authoritative empty response invalidates lookups still in flight,
  // including a first read where there is no known revision to retire.
  private pending = new Map<string, Set<symbol>>()
  private source: NoticeSource
  private now: () => number

  constructor(source: NoticeSource, now = Date.now) {
    this.source = source
    this.now = now
  }

  async read(scope: Assembly) {
    const key = scopeKey(scope)
    const atStart = this.latest.get(key)
    const requests = this.pending.get(key) ?? new Set<symbol>()
    this.pending.set(key, requests)
    const token = Symbol()
    requests.add(token)
    let snapshot
    try {
      snapshot = await this.source.current({ ...scope })
      if (!requests.has(token)) return undefined
    } finally {
      requests.delete(token)
      if (!requests.size && this.pending.get(key) === requests) this.pending.delete(key)
    }
    const prior = this.latest.get(key)
    if (!snapshot) {
      // An older empty lookup cannot revoke a newer publication that finished first.
      if (prior === atStart) {
        requests.clear()
        if (prior) prior.content = null
      }
      return undefined
    }
    const n = snapshot.record
    if (!isNotice(n) || scopeKey(n) !== key || n.publisher !== snapshot.controller ||
        (prior && n.revision < prior.revision)) return undefined

    // Compare the fields in a fixed order, independently of JSON property ordering.
    const content = JSON.stringify([n.publisher, n.issued_ms, n.expires_ms,
      n.language, n.title, n.body, n.services])
    const entry = prior && n.revision === prior.revision
      ? prior : { revision: n.revision, content, alerted: false }
    if (entry.content !== content) return undefined
    this.latest.set(key, entry)

    // Even an expired newer revision supersedes older, longer-lived advertisements.
    const time = this.now()
    if (!Number.isSafeInteger(time) || time < n.issued_ms || time >= n.expires_ms)
      return undefined
    const alert = !entry.alerted
    entry.alerted = true
    const services = n.services.filter(s => s === 'market.buy_orders' || s === 'freight.inquiries')
    return { notice: n, alert, services }
  }
}

export async function inbox(client: ReadOnlyNoticeClient, scope: Assembly) {
  const result = await client.read(scope)
  if (!result) return undefined
  const { notice, alert, services } = result
  return { alert, services, assembly: notice.assembly, expires_ms: notice.expires_ms,
    text: [notice.title, notice.body].join('\n') }
}

export async function agent(client: ReadOnlyNoticeClient, scope: Assembly) {
  const result = await client.read(scope)
  if (!result) return undefined
  const { notice, alert, services } = result
  return { alert, services, network: notice.network, tenant: notice.tenant,
    assembly: notice.assembly, publisher: notice.publisher, revision: notice.revision,
    expires_ms: notice.expires_ms }
}
