// Optional integration test with the fixture's disposable sessions. The
// DevTools pipe is inherited by the direct child. No debugger listener.
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { setTimeout as delay } from 'node:timers/promises'
import assert from 'node:assert/strict'

export function chrome(executable, temp, origin) {
  assert.equal(origin, 'http://127.0.0.1:8895')
  const child = spawn(
    executable,
    [
      '--headless',
      '--remote-debugging-pipe',
      '--no-first-run',
      '--no-default-browser-check',
      '--disable-background-networking',
      '--disable-sync',
      '--disable-extensions',
      '--disable-dev-shm-usage',
      '--user-data-dir=' + temp + '/chrome',
      'about:blank',
    ],
    { stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'] },
  )
  const stopped = once(child, 'exit')
  let counter = 0,
    buffer = ''
  const pending = new Map()
  child.stdio[4].setEncoding('utf8')
  child.stdio[4].on('data', (chunk) => {
    buffer += chunk
    let i
    while ((i = buffer.indexOf('\0')) >= 0) {
      const msg = JSON.parse(buffer.slice(0, i))
      buffer = buffer.slice(i + 1)
      pending.get(msg.id)?.(msg)
    }
  })
  function send(method, params = {}, sessionId) {
    const id = ++counter
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        pending.delete(id)
        reject(Error('Chrome timed out on ' + method))
      }, 8000)
      pending.set(id, (msg) => {
        clearTimeout(timer)
        pending.delete(id)
        if (msg.error) reject(Error('Chrome rejected ' + method))
        else resolve(msg.result)
      })
      child.stdio[3].write(
        JSON.stringify({ id, method, params, sessionId }) + '\0',
      )
    })
  }
  return {
    async close() {
      if (child.exitCode === null) {
        await send('Browser.close').catch(() => child.kill())
        await Promise.race([stopped, delay(2000)])
        if (child.exitCode === null) child.kill()
        await stopped
      }
    },
    async tab(cookie, channel, mobile = false) {
      const { browserContextId } = await send('Target.createBrowserContext')
      const { targetId } = await send('Target.createTarget', {
        url: 'about:blank',
        browserContextId,
      })
      const { sessionId } = await send('Target.attachToTarget', {
        targetId,
        flatten: true,
      })
      const call = (method, params) => send(method, params, sessionId)
      const [name, value] = cookie.split('=')
      assert.equal(name, '__Host-session')
      const cookieResult = await call('Network.setCookie', {
        url: origin + '/',
        name,
        value,
        secure: true,
        httpOnly: true,
        path: '/',
      })
      assert.ok(cookieResult.success)
      await call('Emulation.setDeviceMetricsOverride', {
        mobile,
        width: mobile ? 390 : 1440,
        height: mobile ? 844 : 960,
        deviceScaleFactor: 1,
      })
      const evaluate = async (expression) => {
        const v = await call('Runtime.evaluate', {
          expression,
          returnByValue: true,
        })
        if (v.exceptionDetails) throw Error('Browser expression failed')
        return v.result.value
      }
      const wait = async (expression, label) => {
        for (let i = 0; i < 100; i++) {
          if (await evaluate('Boolean(' + expression + ')').catch(() => false))
            return
          await delay(70)
        }
        throw Error('Console timed out on ' + label)
      }
      const click = async (selector) => {
        const button =
          'document.querySelector(' + JSON.stringify(selector) + ')'
        await wait(button, selector)
        await evaluate(button + '.click()')
      }
      const counts = async (n) =>
        wait(
          'document.querySelectorAll("#feed article").length === ' + n,
          'message count ' + n,
        )
      await call('Page.navigate', { url: origin + '/app' })
      await click('nav [data-id="' + channel + '"]')
      await wait('document.querySelector("#coverage.live")', 'live status')
      return {
        wait,
        click,
        counts,
        async validate() {
          await wait(
            'document.documentElement.scrollWidth <= innerWidth',
            'viewport',
          )
          await wait(
            'document.querySelector("#feed")?.textContent.includes("<b>hail</b>") && !document.querySelector("#feed b")',
            'escaped hail',
          )
          await counts(3)
          await click('[data-op=filter][data-id=hail]')
          await counts(2)
          await click('[data-op=filter][data-id=all]')
          await evaluate(
            'document.querySelector("#find").value="offline";document.querySelector("#find").dispatchEvent(new Event("input",{bubbles:true}))',
          )
          await counts(1)
          await click('[data-op=lock]')
          await counts(0)
          await click('[data-op=resume]')
          await counts(3)
          const before = await evaluate('performance.timeOrigin')
          await call('Page.reload')
          await wait('performance.timeOrigin!==' + before, 'reload')
          await counts(3)
        },
      }
    },
  }
}
