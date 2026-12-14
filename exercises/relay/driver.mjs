import { execFileSync, execFile } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { promisify } from 'node:util'

export async function trial(test) {
  const LAB = mkdtempSync(tmpdir() + '/stillchord-relay-')
  const invoke = async (exec, args) => {
    const out = await exec(
      process.execPath,
      ['--no-warnings', 'exercises/relay/field.mjs', ...args.map(String)],
      { env: { LAB } },
    )
    return JSON.parse(out.stdout ?? out)
  }
  try {
    const run = (...args) => invoke(execFileSync, args)
    await run('control', 'init')
    await test(run, (...args) => invoke(promisify(execFile), args), LAB)
  } finally {
    rmSync(LAB, { recursive: true })
  }
}
