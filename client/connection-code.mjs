import { createInterface } from 'node:readline'
import { Writable } from 'node:stream'

// Only the gateway can confirm a code is current and unused.
export function parseConnectionCode(code) {
  const [origin, id, proof, ...extra] = code.trim().split('|')
  if (
    extra.length ||
    !/^wss?:\/\/[^/@?#]+$/.test(origin) ||
    !/^([\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12})$/i.test(id) ||
    !/^[-a-f0-9]{72}$/i.test(proof)
  )
    return null
  return { origin, id, proof }
}

export async function readConnectionCode(
  input = process.stdin,
  feedback = process.stderr,
) {
  const tty = !!input.isTTY
  const reader = createInterface({
    input,
    output: new Writable({
      write(_chunk, _encoding, done) {
        done()
      },
    }),
    terminal: tty,
    historySize: 0,
  })
  let previous
  let finished = false
  // Readline edits the line first. Report one state per chunk, even for a
  // large paste. Never forward its redraws or any part of the input.
  function refresh() {
    if (finished) return
    const message = !reader.line
      ? 'Waiting for paste (input hidden).'
      : parseConnectionCode(reader.line)
        ? 'Code received. Press Enter to pair.'
        : process.env.TERM === 'dumb'
          ? 'Input incomplete or invalid. Press Ctrl+C to cancel and retry.'
          : 'Input incomplete or invalid. Press Ctrl+U to clear and paste again.'
    if (message !== previous) feedback.write(message + '\n')
    previous = message
  }
  if (tty) {
    reader.once('line', () => {
      finished = true
    })
    reader.once('SIGINT', () => {
      finished = true
      reader.close()
    })
    input.on('data', refresh)
    feedback.write(
      'Confirm the gateway before pasting your private connection code.\n',
    )
    refresh()
  }
  try {
    for await (const line of reader) return line
  } finally {
    input.off('data', refresh)
    reader.close()
  }
  if (!tty) return ''
  feedback.write('Pairing cancelled.\n')
  return null
}
