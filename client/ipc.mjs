// One request per loopback TLS connection. Each owner creates a fresh
// random pre-shared key. Credentials from the gateway never travel here.
import tls from 'node:tls'
import schema from '../stillchord_contract/commands.json' with { type: 'json' }
import { once } from 'node:events'
import { dirname, join } from 'node:path'
import { check, read, write, forget, random, fail } from './store.mjs'
import { decode } from './json.mjs'
const common = {
  minVersion: 'TLSv1.2',
  maxVersion: 'TLSv1.2',
  ciphers: 'ECDHE-PSK-CHACHA20-POLY1305',
}
const file = (path) => join(path, 'local.json')
const host = '127.0.0.1'
export function errorResult(op, e) {
  const known =
    typeof e?.code === 'string' &&
    typeof e.message === 'string' &&
    /^[a-z_]{2,32}$/.test(e.code)
  const code = known ? e.code : 'internal'
  return {
    v: 1,
    ok: false,
    op,
    error: {
      code,
      message:
        code === 'storage'
          ? 'Stop the radio and verify private storage before resuming.'
          : known
            ? e.message.slice(0, 300)
            : 'Operation failed. Check radio health and permissions.',
      retryable: ['busy', 'not_running'].includes(code),
    },
  }
}
export async function serve(path, radio) {
  const key = random(),
    generation = random(16),
    sockets = new Set()
  const server = tls.createServer({
    ...common,
    handshakeTimeout: 4000,
    pskCallback: (_, id) =>
      id === generation ? Buffer.from(key, 'base64url') : null,
  })
  server.maxConnections = 128
  server.on('connection', (socket) => {
    sockets.add(socket)
    socket.on('error', () => socket.destroy())
    socket.on('close', () => sockets.delete(socket))
  })
  server.on('secureConnection', (socket) => {
    let off,
      buf = Buffer.alloc(0)
    socket.on('error', () => socket.destroy())
    socket.on('close', () => off?.())
    socket.setTimeout(10000, () => socket.destroy())
    const send = (obj) => {
      if (!obj || socket.destroyed || socket.writableLength > 131072) {
        socket.destroy()
        return
      }
      const line = JSON.stringify(obj) + '\n'
      if (Buffer.byteLength(line) > 32769) {
        socket.destroy()
        return
      }
      socket.write(line)
    }
    socket.on('data', async function receive(chunk) {
      buf = Buffer.concat([buf, chunk])
      if (buf.length > 65536) return socket.destroy()
      if (!buf.includes(10)) return
      socket.off('data', receive)
      socket.on('data', () => socket.destroy())
      let op, request_id
      try {
        const req = decode(buf)
        if (
          req?.v !== 1 ||
          req.character !== radio.id ||
          !/^[-_a-zA-Z0-9]{1,32}$/.test(req.request_id) ||
          typeof req.request_id !== 'string' ||
          Object.keys(req).some(
            (k) => !['v', 'op', 'args', 'request_id', 'character'].includes(k),
          )
        )
          fail('invalid_arguments', 'Invalid local request')
        request_id = req.request_id
        op =
          typeof req.op === 'string' && /^[a-z.]{1,24}$/.test(req.op)
            ? req.op
            : 'invalid'
        socket.setTimeout(0)
        if (op === 'events') {
          off = radio.subscribe(req.args, send)
          if (socket.destroyed) off()
          return
        }
        send({
          ...(await radio.request(op, req.args, { request_id })),
          request_id,
        })
      } catch (e) {
        send({ ...errorResult(op, e), request_id })
      }
      socket.end()
    })
  })
  server.listen({ host, port: 0 })
  await once(server, 'listening')
  try {
    write(file(path), {
      key,
      generation,
      port: server.address().port,
      v: 1,
      id: radio.id,
    })
  } catch (e) {
    server.close()
    throw e
  }
  return () => {
    forget(file(path))
    server.close()
    for (const socket of sockets) socket.destroy()
  }
}

// Pull one response at a time. Suspending at yield also pauses reads from
// the socket, so slow consumers never accumulate an unbounded event queue.
export async function* exchange(binding, op, args, signal) {
  if (signal?.aborted) return
  let info
  try {
    check(dirname(binding.path), true)
    check(binding.path, true)
    info = read(file(binding.path))
  } catch (error) {
    if (error.code !== 'ENOENT')
      fail('unavailable', 'Invalid local radio discovery')
    fail(
      'not_running',
      'Radio stopped. Ask the operator to run node stillchord.mjs run --as ID on the paired host. Use list to find the ID.',
    )
  }
  const { key, generation, port, id } = info ?? {}
  if (
    info?.v !== 1 ||
    id !== binding.id ||
    !Number.isInteger(port) ||
    port < 1 ||
    port > 65535 ||
    typeof generation !== 'string' ||
    !/^[a-zA-Z0-9_-]{22}$/.test(generation) ||
    typeof key !== 'string' ||
    !/^[a-zA-Z0-9_-]{43}$/.test(key)
  )
    fail('unavailable', 'Stale radio discovery')
  const request_id = random(16)
  const line =
    JSON.stringify({ v: 1, character: id, request_id, op, args }) + '\n'
  if (Buffer.byteLength(line) > 65536)
    fail('invalid_arguments', 'Request exceeds the local size limit')
  const socket = tls.connect({
    ...common,
    host,
    port,
    signal,
    rejectUnauthorized: false,
    pskCallback: () => ({
      identity: generation,
      psk: Buffer.from(key, 'base64url'),
    }),
  })
  socket.setTimeout(30000, () => socket.destroy(new Error('Timed out')))
  let sent = false
  try {
    await once(socket, 'secureConnect')
    socket.write(line)
    sent = true
    let buffer = Buffer.alloc(0)
    for await (const bytes of socket) {
      buffer = Buffer.concat([buffer, bytes])
      let end
      while ((end = buffer.indexOf(10)) !== -1) {
        if (end > 32768) fail('invalid_json', 'Response exceeds local limit')
        const value = decode(buffer.subarray(0, end))
        buffer = buffer.subarray(end + 1)
        if (signal?.aborted) return
        if (value?.v !== 1) fail('invalid_json', 'Invalid response version')
        if (value.request_id === request_id) {
          if (
            typeof value.ok !== 'boolean' ||
            (value.ok
              ? op === 'events' || value.character !== id
              : typeof value.error?.code !== 'string' ||
                typeof value.error?.message !== 'string')
          )
            fail('invalid_json', 'Invalid local response')
          yield value
          return
        }
        if (
          op !== 'events' ||
          value.character !== id ||
          value.request_id !== undefined ||
          typeof value.type !== 'string'
        )
          fail('invalid_json', 'Mismatched response')
        socket.setTimeout(0)
        yield value
        if (value.type === 'closed' || signal?.aborted) return
      }
      if (buffer.length > 32768)
        fail('invalid_json', 'Response exceeds local limit')
    }
  } catch (e) {
    if (e.code === 'invalid_json') throw e
  } finally {
    socket.destroy()
  }
  if (signal?.aborted) return
  if (sent && ['publish', 'checkpoint'].includes(schema.commands[op]?.kind))
    fail(
      'unknown',
      'Connection lost. Inspect receipts or checkpoints before retrying.',
    )
  fail(
    'unavailable',
    'Local radio connection interrupted. Check status and resume.',
  )
}

// Preserve the callback interface used by the CLI and existing embedders.
export async function invoke(binding, op, args, onEvent, signal) {
  for await (const value of exchange(binding, op, args, signal)) {
    if (value.request_id !== undefined) return value
    await onEvent(value)
  }
}
