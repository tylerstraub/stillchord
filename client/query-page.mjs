import { createHash, randomBytes } from 'node:crypto'
import { render } from './cli.mjs'
import { fail } from './args.mjs'

const lifetime = 15 * 60 * 1000
const maxTokens = 256
const scan = 512
const invalid = () =>
  fail(
    'invalid_cursor',
    'Continuation expired, changed or outside this scope. Start a new query.',
  )
const digest = (value) =>
  createHash('sha256').update(JSON.stringify(value)).digest('base64url')
const token = () => 'p.' + randomBytes(24).toString('base64url')

export function expireCursors(s, now) {
  if (!s.cursors) return
  for (const [id, item] of Object.entries(s.cursors))
    if (item.expires <= now) delete s.cursors[id]
}

function save(s, id, state) {
  const ids = Object.keys(s.cursors)
  if (ids.length >= maxTokens) delete s.cursors[ids[0]]
  s.cursors[id] = state
}

export function readToken(s, id, op, binding) {
  const record = Object.hasOwn(s.cursors, id) && s.cursors[id]
  if (
    !record ||
    record.op !== op ||
    record.binding !== binding ||
    record.expires <= Date.now()
  )
    invalid()
  return record
}

export function scope(s, args, context) {
  return digest([
    s.origin,
    s.id,
    args.consumer ?? 'primary',
    !!(context.offline || args.offline),
    context.caller,
  ])
}

// Local list has no journal. This checksum binds paging to the registry view,
// not access. The OS user must still pass registry permission checks on each read.
function listPosition(cursor, hash) {
  const [index, limit, max_bytes, checksum, ...extra] = cursor.split('.')
  const args = { limit: Number(limit), max_bytes: Number(max_bytes) }
  if (
    extra.length ||
    !/^[1-9]\d{0,8}$/.test(index) ||
    !Number.isInteger(args.limit) ||
    args.limit < 1 ||
    args.limit > 100 ||
    !Number.isInteger(args.max_bytes) ||
    args.max_bytes < 1024 ||
    args.max_bytes > 32768 ||
    checksum !== digest([hash, Number(index), args])
  )
    invalid()
  return { index: Number(index), args }
}

/** Snapshot metadata lives in the encrypted journal; the CLI gets an opaque handle. */
export function view(s, op, args, context) {
  const binding = scope(s, args, context)
  const now = Date.now()
  if (op === 'list') {
    const hash = digest([binding, s.pairings])
    return {
      op,
      hash,
      ...(args.cursor ? listPosition(args.cursor, hash) : { index: 0, args }),
    }
  }
  return args.cursor
    ? { ...readToken(s, args.cursor, op, binding) }
    : { op, args: { ...args }, index: 0, binding, now, expires: now + lifetime }
}

function sizeError() {
  fail(
    'invalid_arguments',
    'Record metadata exceeds this budget. Start again with --max-bytes 32768.',
  )
}

/**
 * Bound both byte representations, including line ending, continuation and
 * acknowledgement. Peek before advancing. An unreturned match survives.
 */
export function page(s, snapshot, base, rows, select, ack) {
  const { index, op, args } = snapshot
  const limit = args.limit ?? 20
  const max_bytes = args.max_bytes ?? 8192
  const items = []
  const data = { ...base.data, items }
  const next = token()
  const ticket = ack ? token() : null
  const result = (stop, offset) => {
    let cursor = null
    if (stop !== 'end')
      cursor =
        op === 'list'
          ? [
              offset,
              limit,
              max_bytes,
              digest([snapshot.hash, offset, { limit, max_bytes }]),
            ].join('.')
          : next
    if (ticket && items.length) data.ack_page = ticket
    else delete data.ack_page
    return {
      ...base,
      data,
      page: {
        returned: items.length,
        stop,
        next: cursor,
        more: stop === 'end' ? 'no' : stop === 'scan' ? 'unknown' : 'yes',
      },
    }
  }
  // Reserve the longer Python module prefix for either text client.
  const launcher = ['python3', '-m', 'stillchord']
  const fits = (value) =>
    [true, false].every(
      (json) =>
        Buffer.byteLength(render(value, json, launcher)) + 1 <= max_bytes,
    )
  let i = index
  let stop = 'end'
  for (; i < rows.length; i++) {
    if (i - index >= scan) {
      stop = 'scan'
      break
    }
    const item = select(rows[i])
    if (!item) continue
    if (items.length === limit) {
      stop = 'limit'
      break
    }
    if (op === 'message' && snapshot.offset) {
      const scalars = [...item.text]
      Object.assign(item, {
        offset: snapshot.offset,
        end: scalars.length,
        text: scalars.slice(snapshot.offset).join(''),
      })
    }
    items.push(item)
    // A future scan boundary has the longest continuation metadata.
    if (fits(result(i + 1 === rows.length ? 'end' : 'scan', i + 1))) continue
    items.pop()
    stop = 'bytes'
    if (items.length) break
    if (!Object.hasOwn(item, 'text')) sizeError()
    // Determine the longest complete scalar prefix including truncation
    // metadata. Message continuation uses scalar offsets within the body.
    const offset = snapshot.offset ?? 0
    const text = [...item.text]
    const chunk = (n) => {
      const part = {
        ...item,
        text: text.slice(0, n).join(''),
        truncated: ['text'],
      }
      if (op === 'message') Object.assign(part, { offset, end: offset + n })
      return part
    }
    let lo = 0,
      hi = text.length
    while (lo < hi) {
      const n = Math.ceil((lo + hi) / 2)
      items.push(chunk(n))
      if (fits(result('bytes', i))) lo = n
      else hi = n - 1
      items.pop()
    }
    if (!lo) sizeError()
    items.push(chunk(lo))
    if (op === 'message') snapshot.offset = offset + lo
    else if (++i === rows.length) stop = 'end'
    break
  }
  const output = result(stop, i)
  if (!fits(output)) sizeError()
  if (output.page.next && op !== 'list')
    save(s, next, { ...snapshot, index: i })
  if (data.ack_page)
    save(s, ticket, {
      ...ack,
      through: items.at(-1).seq,
      op: 'ack',
      expires: snapshot.expires,
      binding: snapshot.binding,
    })
  return output
}

export function stable(snapshot, values) {
  const hash = digest(values)
  if (snapshot.frozen && snapshot.frozen !== hash) invalid()
  snapshot.frozen = hash
}
