// One command schema for Node, Python, SDK and IPC input.
import schema from '../stillchord_contract/commands.json' with { type: 'json' }
const { commands, options, help: hints } = schema
const typeOf = (key) => options[key]?.type
const invalidCommand = 'Unknown command. See stillchord --help.'

export function fail(code, message) {
  throw Object.assign(new Error(message), { code })
}
const invalid = (message) => fail('invalid_arguments', message)
function check(condition, message) {
  if (!condition) invalid(message)
}

export function help(op) {
  if (!op)
    return [
      hints.title,
      ...Object.entries(commands).map(
        ([name, cmd]) =>
          '  ' + name.replace('.', ' ').padEnd(16) + cmd.description,
      ),
      ...hints.footer,
    ].join('\n')
  check(Object.hasOwn(commands, op), invalidCommand)
  const cmd = commands[op]
  const usage = cmd.positionals.join(' ').toUpperCase()
  const labels = cmd.options.map((key) => {
    const option = options[key]
    return (
      '--' + key.replaceAll('_', '-') + (option.label ? ' ' + option.label : '')
    )
  })
  const lines = [
    `stillchord ${op.replace('.', ' ')} ${usage}`.trim(),
    cmd.description,
    labels.join('  '),
  ]
  if (cmd.positionals.includes('text')) lines.push(hints.stdin)
  if (op === 'status') lines.push(hints.status)
  if (cmd.options.includes('fields')) {
    const { always, selectable } = options.fields
    lines.push(
      hints.search,
      '--fields ' + selectable.join(','),
      'Always included: ' + always.join(','),
      hints.preview,
    )
  }
  if (cmd.options.includes('cursor')) lines.push(hints.cursor)
  if (cmd.transmission) lines.push(hints.transmit)
  return lines.join('\n')
}

/** Parse a strictly positive duration into seconds. */
export function duration(value) {
  const match = /^([1-9]\d{0,8})([smhd])$/.exec(value)
  check(match, 'Expected a duration such as 15m, 2h or 1d.')
  return Number(match[1]) * { s: 1, m: 60, h: 3600, d: 86400 }[match[2]]
}

export function instant(value, now) {
  if (/^\d+[smhd]$/.test(value)) return now - 1000 * duration(value)
  const ms = Date.parse(value)
  check(
    /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d{1,3})?Z$/.test(value) &&
      Number.isFinite(ms) &&
      new Date(ms).toISOString().slice(0, 19) === value.slice(0, 19),
    'Expected a UTC timestamp or a duration such as 2h.',
  )
  return ms
}

const validString = (s, max = 256) =>
  typeof s === 'string' &&
  s.trim() &&
  s.isWellFormed() &&
  Buffer.byteLength(s) <= max
const selector = (s) => validString(s) && !/[\p{Cc}\p{Cf}]/u.test(s)
const safeId = (s) => typeof s === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(s)

/** Validate typed operation arguments before any side effect. */
export function validate(op, args) {
  check(
    typeof op === 'string' && Object.hasOwn(commands, op),
    'Unknown command. See stillchord --help.',
  )
  check(
    args &&
      typeof args === 'object' &&
      !Array.isArray(args) &&
      [Object.prototype, null].includes(Object.getPrototypeOf(args)),
    'Expected an argument object.',
  )
  const cmd = commands[op]
  const keys = [...cmd.options, ...cmd.positionals]
  for (const [key, val] of Object.entries(args)) {
    check(
      keys.includes(key),
      Object.hasOwn(options, key)
        ? `Remove --${key.replaceAll('_', '-')} from ${op.replace('.', ' ')}. See ${op.replace('.', ' ')} --help.`
        : 'Unsupported option for this operation. See command help.',
    )
    if (typeOf(key) === 'flag')
      check(typeof val === 'boolean', 'Expected boolean flag.')
    else if (typeOf(key) === 'integer' || typeOf(key) === 'duration') {
      const [min, max] = options[key].range
      check(
        Number.isSafeInteger(val) && val >= min && val <= max,
        `Expected ${key} in ${min}..${max}.`,
      )
    } else if (key === 'to' && cmd.transmission) {
      check(
        Array.isArray(val) &&
          val.length > 0 &&
          val.length <= 128 &&
          val.every(selector),
        'Expected a nonempty recipient list.',
      )
      check(new Set(val).size === val.length, 'Duplicate recipient.')
    } else if (['id', 'message', 'operation_id', 'reply_to'].includes(key)) {
      check(safeId(val), 'Invalid ID.')
    } else if (['resume', 'page', 'cursor'].includes(key)) {
      check(
        typeof val === 'string' && /^[A-Za-z0-9_.-]{1,8192}$/.test(val),
        'Malformed token.',
      )
    } else if (key === 'text' || key === 'search')
      check(
        validString(val, 8192),
        'Expected nonempty UTF-8 text up to 8192 bytes.',
      )
    else check(selector(val), 'Invalid or empty selector.')
  }
  if (args.cursor) {
    check(
      Object.keys(args).every((k) =>
        ['cursor', 'offline', 'consumer', 'as', 'json'].includes(k),
      ),
      'Resume with just --cursor and the same identity, consumer and offline mode.',
    )
    return args
  }
  if (args.resume)
    check(
      Object.keys(args).every((k) => ['resume', 'as', 'json'].includes(k)),
      'Do not mix --resume with new filters.',
    )
  for (const key of [...cmd.positionals, ...(cmd.required ?? [])])
    check(args[key], schema.missing[key])
  if (op.startsWith('status.'))
    check(
      Boolean(args.channel) !== Boolean(args.all),
      'Specify either --channel or --all.',
    )
  if (op === 'status.set')
    check(
      [...args.text].length <= 160 && !/[\p{Cc}\p{Zl}\p{Zp}]/u.test(args.text),
      'Status requires a single line up to 160 characters.',
    )
  if (op === 'ack')
    check(
      [args.message, args.page, args.expired_through].filter(Boolean).length ===
        1,
      'Specify exactly one of --message, --page or --expired-through.',
    )
  if (op === 'reply')
    check(!(args.to && args.broadcast), 'Choose --to or --broadcast.')
  if (args.sort)
    check(
      ['oldest', 'newest'].includes(args.sort),
      'Expected oldest or newest.',
    )
  if (args.consumer)
    check(
      /^[a-zA-Z0-9_-][a-zA-Z0-9_.-]{0,63}$/.test(args.consumer),
      'Invalid consumer name.',
    )
  if (args.since || args.until) {
    const now = Date.now()
    check(
      (args.since ? instant(args.since, now) : -Infinity) <
        (args.until ? instant(args.until, now) : Infinity),
      'Expected since before until.',
    )
  }
  return args
}

/** Read command tokens. Body retrieval is injected so help never consumes stdin. */
export function parseTokens(argv, readBody) {
  const parts = []
  const args = {}
  for (let i = 0; i < argv.length; i++) {
    const token = argv[i]
    if (token === '--') {
      parts.push(...argv.slice(i + 1))
      break
    }
    if (!token.startsWith('--')) {
      parts.push(token)
      continue
    }
    const equal = token.indexOf('=')
    const raw = equal === -1 ? token.slice(2) : token.slice(2, equal)
    const key = raw.replaceAll('-', '_')
    check(
      !raw.includes('_') && Object.hasOwn(options, key),
      'Unknown option. See command help.',
    )
    check(
      equal === -1 || typeOf(key) !== 'flag',
      'Boolean flags do not take values.',
    )
    const value =
      equal !== -1
        ? token.slice(equal + 1)
        : typeOf(key) === 'flag'
          ? true
          : argv[++i]
    check(
      value !== undefined &&
        (value === true || equal !== -1 || !value.startsWith('--')),
      'Missing option value.',
    )
    if (key === 'to') (args.to ??= []).push(value)
    else {
      check(!Object.hasOwn(args, key), 'Duplicate option.')
      if (typeOf(key) === 'integer') {
        check(/^[1-9]\d*$/.test(value), 'Expected a positive integer.')
        args[key] = Number(value)
      } else args[key] = typeOf(key) === 'duration' ? duration(value) : value
    }
  }
  let op = parts.shift()
  check(!op?.includes('.'), 'Use spaces between commands.')
  if (parts.length && Object.hasOwn(commands, op + '.' + parts[0]))
    op += '.' + parts.shift()
  if (args.version) return { op: 'version', args: { json: !!args.json } }
  if (args.help || (!op && !argv.length))
    return { op: 'help', args: { command: op, json: !!args.json } }
  check(
    op && Object.hasOwn(commands, op),
    'Unknown command. See stillchord --help.',
  )
  const cmd = commands[op]
  if (!cmd.transmission && args.to) {
    check(args.to.length === 1, 'Duplicate filter.')
    args.to = args.to[0]
  }
  if (op === 'receipt')
    check(
      !Object.hasOwn(args, 'operation_id'),
      'Pass receipt ID as a positional argument.',
    )
  for (const key of cmd.positionals) {
    if (key === 'text' && args.stdin) {
      check(parts.length === 0, 'Pass --stdin or TEXT, not both.')
      delete args.stdin
      args.text = readBody()
    } else if (parts.length) args[key] = parts.shift()
  }
  check(!parts.length, 'Unexpected positional argument. See command help.')
  return { op, args: validate(op, args) }
}
