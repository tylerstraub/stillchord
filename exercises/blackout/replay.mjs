import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import assert from 'node:assert/strict'

const LAB = mkdtempSync(tmpdir() + '/blackout-')
const run = (...args) =>
  JSON.parse(
    execFileSync(process.execPath, ['--no-warnings', 'exercises/blackout/field.mjs', ...args], {
      env: { LAB },
    }),
  )
try {
  const trace = readFileSync(new URL('actions.jsonl', import.meta.url), 'utf8')
    .trim()
    .split('\n')
    .map((s) => JSON.parse(s))
  for (const { role, op, args } of trace) run(role, op, ...args)
  assert.deepEqual(run('control', 'log'), trace)
  run('control', 'cut', '29')
  const tasks = run('wake', 'board').tasks
  assert.deepEqual(
    tasks.map((t) => [t.state, t.receipt.by, t.receipt.epoch, t.receipt.result]),
    [
      ['completed', 'tide', 3, '100'],
      ['completed', 'wake', 1, 'gamma'],
      ['completed', 'lumen', 5, '100-gamma'],
    ],
  )
  console.log('Blackout replay matched', trace.length, 'actions and all three completion receipts')
} finally {
  rmSync(LAB, { recursive: true })
}
