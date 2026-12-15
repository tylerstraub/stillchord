import { readSync } from 'node:fs'
import schema from '../stillchord_contract/commands.json' with { type: 'json' }
import { fail, parseTokens } from './args.mjs'
export { help, validate } from './args.mjs'

function body() {
  const data = Buffer.alloc(8193)
  let used = 0
  while (used < data.length) {
    const n = readSync(0, data, used, data.length - used)
    if (!n) break
    used += n
  }
  if (used > 8192) fail('invalid_arguments', 'Text exceeds 8192 bytes.')
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(
      data.subarray(0, used),
    )
  } catch {
    fail('invalid_arguments', 'Expected UTF-8 text.')
  }
}

/** Parse arguments, never treating stdin as commands. */
export function parse(argv) {
  return parseTokens(argv, body)
}

export const version = schema.version
const codes = schema.exitCodes

export function exitCode(value) {
  if (value.ok) return 0
  return Object.hasOwn(codes, value.error?.code) ? codes[value.error.code] : 1
}

// Use quoted strings for all untrusted values, including names. Escape bidi
// formatting, C1 controls and Unicode separators left literal by JSON.stringify.
function literal(value) {
  return JSON.stringify(value).replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, (c) =>
    Array.from(
      { length: c.length },
      (_, i) => '\\u' + c.charCodeAt(i).toString(16).padStart(4, '0'),
    ).join(''),
  )
}
const line = (object) =>
  Object.entries(object)
    .filter(([, v]) => v !== undefined)
    .map(([key, v]) => key + '=' + literal(v))
    .join(' ')

/** Return one complete result without a trailing newline. */
export function render(
  value,
  json = false,
  launcher = ['node', 'stillchord.mjs'],
) {
  if (json) return JSON.stringify(value)
  if (typeof value === 'string') return value
  const { v, ok, request_id, op, data, page, error, ...meta } = value
  const lines = []
  if (error) lines.push('ERROR ' + line(error))
  if (op || Object.keys(meta).length)
    lines.push([op, line(meta)].filter(Boolean).join(' '))
  if (data && typeof data === 'object') {
    const { items, ...summary } = data
    if (Object.keys(summary).length) lines.push(line(summary))
    for (const item of items ?? []) {
      // A scoped result only needs to identify its channel once.
      if (meta.channel && item.channel === meta.channel) {
        const { channel, ...fields } = item
        lines.push(line(fields))
      } else lines.push(line(item))
    }
  } else if (data !== undefined) lines.push(literal(data))
  if (
    page &&
    !(op === 'receipt' && page.stop === 'end' && page.returned === 0)
  ) {
    lines.push(`${page.returned} returned · ${page.stop} · more=${page.more}`)
    if (page.next) {
      const argv = [...launcher, op]
      if (meta.character && op !== 'list') argv.push('--as', meta.character)
      if (meta.consumer) argv.push('--consumer', meta.consumer)
      if (meta.offline) argv.push('--offline')
      argv.push('--cursor', page.next)
      // Only emit a runnable command for strictly safe argument tokens.
      lines.push(
        'CONTINUE ' +
          argv
            .map((s) => (/^[a-zA-Z0-9_.-]+$/.test(s) ? s : literal(s)))
            .join(' '),
      )
    }
  }
  return lines.join('\n')
}
