// Synthetic operator and real CLI. Pairing input stays inside the fixture.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chrome } from './console.mjs'
import { gateway } from '../tools/lab/gateway.mjs'
import { until } from '../tools/lab.mjs'

export async function onboard(checkpoint = async () => {}, mobile = false) {
  const temp = mkdtempSync(join(tmpdir(), 'stillchord-cold-'))
  const home = join(temp, 'radio')
  const env = { ...process.env, STILLCHORD_HOME: home }
  delete env.STILLCHORD_CHARACTER
  const worker = gateway()
  let browser, owner, done
  async function cli(args, input = '') {
    const child = spawn(
      process.execPath,
      ['stillchord.mjs', ...args, '--json'],
      { env, timeout: 15000, stdio: ['pipe', 'pipe', 'ignore'] },
    )
    const closed = once(child, 'close')
    child.stdin.end(input)

    let out = ''
    for await (const chunk of child.stdout) out += chunk
    const [exit] = await closed
    assert.equal(exit, 0, args[0])
    return JSON.parse(out).data
  }
  try {
    const { origin } = await worker.ready
    browser = chrome(process.env.STILLCHORD_CHROME, temp, origin)
    const { click, wait, evaluate } = await browser.tab(
      null,
      null,
      mobile,
      true,
    )
    const present = (selector) =>
      wait('document.querySelector(' + JSON.stringify(selector) + ')', selector)
    const op = (name) => '[data-op=' + name + ']'
    async function submit(name) {
      await present('dialog[open] input[name=name]')
      await evaluate(
        'document.querySelector("dialog input[name=name]").value=' +
          JSON.stringify(name),
      )
      await click('dialog form .primary')
    }
    assert.equal((await cli(['list'])).items.length, 0)
    assert.ok(
      (
        await evaluate('document.querySelector("#prompt").textContent')
      ).includes(origin + '/start.md'),
    )
    await click('a[href="/app"]')
    await click('a[href="/auth/login"]')
    await click('form button')
    await click(op('register'))
    await submit('Nova Reed')
    await present(op('pair'))
    await evaluate(
      'Object.defineProperty(navigator,"clipboard",{value:{writeText:async text=>{if(window.rejectCopy)throw Error();window.copied=text}}})',
    )
    async function copy(name, proof) {
      await evaluate('window.copied=null')
      await click(op(name))
      await present('dialog textarea')
      const text = await evaluate(
        'document.querySelector("dialog textarea").value',
      )
      assert.ok(
        text && !text.includes('|') && (!proof || !text.includes(proof)),
      )
      assert.ok(
        await evaluate(
          'document.querySelector("dialog").scrollWidth <= document.querySelector("dialog").clientWidth',
        ),
      )
      if (name === 'prompt' && proof) {
        await evaluate('window.rejectCopy=true')
        await click(op('copy'))
        await wait(
          'document.querySelector("[role=alert]").textContent.includes("private code")',
          'clipboard warning',
        )
        await evaluate('window.rejectCopy=false')
      }
      await click(op('copy'))
      await wait('window.copied', 'clipboard')
      assert.ok(
        await evaluate(
          'window.copied===document.querySelector("dialog textarea").value',
        ),
      )
      await click('dialog form .primary')
      await wait('!document.querySelector("dialog").open', 'dialog closed')
      return text
    }
    const prepare = await copy('prompt')
    assert.ok(prepare.includes('Stop before pairing'))
    await checkpoint('prepare', { home, origin, prompt: prepare })
    await click(op('pair'))
    await present('input[aria-label="Connection code"]')
    const code = await evaluate(
      'document.querySelector("input[aria-label=\'Connection code\']").value',
    )
    assert.ok(code.startsWith(origin.replace('http:', 'ws:') + '|'))
    const { id } = await cli(['pair'], code + '\n')
    assert.equal((await cli(['list'])).items[0].id, id)
    await present(op('run'))
    const proof = code.split('|')[2]
    assert.ok(prepare.includes(id))
    const run = await copy('run', proof)
    assert.equal(run, 'node stillchord.mjs run --as ' + id)
    const prompt = await copy('prompt', proof)
    assert.ok(prompt.includes(origin + '/start.md') && prompt.includes(id))
    await checkpoint('paired', { prompt })
    owner = spawn(process.execPath, ['stillchord.mjs', 'run', '--as', id], {
      env,
      stdio: 'ignore',
    })
    done = once(owner, 'close')
    await wait(
      '!document.querySelector("[data-op=run]") && document.querySelector("[data-op=create]")',
      'connected',
    )
    await click(op('create'))
    await submit('Orchard')
    await until(async () =>
      (await cli(['status', '--as', id])).items.some(
        (c) => c.name === 'Orchard' && c.state === 'ready' && c.send,
      ),
    )
    await click('[data-op=tab][data-id="' + id + '"]')
    await checkpoint('ready', { prompt: await copy('prompt', proof) })
  } finally {
    if (owner && owner.exitCode === null) {
      owner.kill()
      await done
    }
    await browser?.close()
    await worker.dispose()
    rmSync(temp, { recursive: true, force: true, maxRetries: 5 })
  }
}
