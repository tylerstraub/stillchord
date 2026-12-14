import test from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { readFileSync } from 'node:fs'
import { setTimeout as sleep } from 'node:timers/promises'

test('terminal filters stale samples even between browser polls', { timeout: 8000 }, async (t) => {
  const child = spawn(process.execPath, ['build/scripts/terminal.js', '--live', '--test'])
  t.after(() => {
    child.kill()
  })
  const [line] = await once(child.stdout, 'data')
  const url = line.toString().trim() + '/feed'
  const sample = JSON.parse(readFileSync('examples/market-notice.json', 'utf8'))
  const first = { ...sample, issued_ms: Date.now() - 1000, expires_ms: Date.now() + 60000 }
  const send = (n: unknown) => child.stdin.write('BEACON ' + JSON.stringify(n) + '\n')
  async function expectRevision(expected: number | undefined) {
    for (let attempt = 0; attempt < 80; attempt++) {
      const snapshot = await (await fetch(url)).json()
      if (snapshot.state === 'Localnet' && snapshot.messages[0]?.record.revision === expected) return
      await sleep(15)
    }
    assert.fail('Unexpected feed state, wanted ' + expected)
  }
  try {
    send(first)
    await expectRevision(3)
    send(null)
    send(first)
    await expectRevision(undefined)
    const newer = { ...first, publisher: 'second', revision: 5 }
    send(newer)
    await expectRevision(5)
    send(first)
    await expectRevision(undefined)
    send(newer)
    await expectRevision(5)
  } finally {
    child.kill()
    await once(child, 'close')
  }
})
