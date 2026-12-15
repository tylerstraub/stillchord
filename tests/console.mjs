// Optional integration test with the fixture's disposable sessions. The
// DevTools pipe is inherited by the direct child. No debugger listener.
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { setTimeout as delay } from 'node:timers/promises'
import assert from 'node:assert/strict'

export function chrome(executable, temp, origin) {
  assert.match(origin, /^http:\/\/127\.0\.0\.1:\d+$/)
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
    async tab(cookie, channel, mobile = false, onboarding = false) {
      // Keep fixture identities isolated. Chrome requires a regular profile
      // for installability checks, so use the disposable lab profile there.
      const context = cookie ? await send('Target.createBrowserContext') : {}
      const { targetId } = await send('Target.createTarget', {
        url: 'about:blank',
        ...context,
      })
      const { sessionId } = await send('Target.attachToTarget', {
        targetId,
        flatten: true,
      })
      const call = (method, params) => send(method, params, sessionId)
      if (cookie) {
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
      }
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
      if (onboarding) {
        await call('Page.navigate', { url: origin + '/' })
        await wait('document.querySelector("#prompt")', 'setup prompt')
        return { click, wait, evaluate }
      }
      if (!cookie) {
        await call('Page.navigate', { url: origin + '/' })
        await wait(
          'document.querySelector("#install:not([hidden])")',
          'install control',
        )
        const manifest = await call('Page.getAppManifest')
        assert.equal(manifest.url, origin + '/manifest.webmanifest')
        assert.deepEqual(manifest.errors, [])
        const ready = await call('Runtime.evaluate', {
          expression:
            'navigator.serviceWorker.ready.then(r => r.active.scriptURL)',
          awaitPromise: true,
        })
        assert.equal(ready.result.value, origin + '/sw.js')
        // Simulate a network failure at the worker, not in the page.
        const { targetInfos } = await send('Target.getTargets')
        const worker = targetInfos.find(
          (t) => t.type === 'service_worker' && t.url === origin + '/sw.js',
        )
        const attached = await send('Target.attachToTarget', {
          targetId: worker.targetId,
          flatten: true,
        })
        const network = (urls) =>
          send('Network.setBlockedURLs', { urls }, attached.sessionId)
        await send('Network.enable', {}, attached.sessionId)
        await network([origin + '/*'])
        await call('Page.navigate', { url: origin + '/app' })
        await wait(
          'document.title === "STILLCHORD / Gateway unavailable"',
          'offline notice',
        )
        await network([])
        await send('Target.detachFromTarget', attached)
        await click('a[href="/app"]')
        await wait('document.querySelector("a[href*=login]")', 'online retry')
        assert.deepEqual((await call('Page.getAppManifest')).errors, [])
        assert.deepEqual(
          (await call('Page.getInstallabilityErrors')).installabilityErrors,
          [],
        )
        const caches = await call('Runtime.evaluate', {
          expression: 'caches.keys()',
          awaitPromise: true,
          returnByValue: true,
        })
        assert.deepEqual(caches.result.value, [])
        console.log(
          'PASS shared manifest, Chrome installability, offline notice and uncached retry',
        )

        await click('a[href="/auth/login"]')
        await click('form button')
      } else await call('Page.navigate', { url: origin + '/app' })
      await click('nav [data-id="' + channel + '"]')
      await wait('document.querySelector("#coverage.live")', 'live status')
      // Hold a real response after the gateway has handled the action.
      // The page can still receive socket notifications while it waits.
      const hold = async (op) => {
        await evaluate(`(() => {
          const original = window.fetch
          window.fetch = async (url, options) => {
            const response = original(url, options)
            if (url !== '/api' || !options?.body ||
                JSON.parse(options.body).op !== ${JSON.stringify(op)}) return response
            window.fetch = original
            const result = await response
            await new Promise(resolve => window.releaseAction = resolve)
            return result
          }
        })()`)
      }
      const submitAndDismiss = async () => {
        await evaluate(`(() => {
          const form = document.querySelector('dialog form')
          const submit = form.onsubmit
          window.actionDone = false
          form.onsubmit = async e => {
            await submit(e)
            window.actionDone = true
          }
          form.requestSubmit()
        })()`)
        await wait('window.releaseAction', 'held action')
        await click('dialog [data-op=cancel]')
        await click('nav [data-id=overview]')
        await click('nav [data-op=create]')
        await evaluate('window.releaseAction(); delete window.releaseAction')
        await wait('window.actionDone', 'settled action')
        assert.equal(
          await evaluate('sessionStorage.getItem("view")'),
          'overview',
        )
        assert.equal(
          await evaluate(
            'document.querySelector("dialog[open] h2")?.textContent',
          ),
          'Create private channel',
        )
        assert.equal(
          await evaluate('!!document.querySelector("dialog input[readonly]")'),
          false,
        )
        await click('dialog [data-op=cancel]')
        await click('nav [data-id="' + channel + '"]')
      }
      return {
        wait,
        click,
        counts,
        async delayedRegistration() {
          await hold('register')
          await click('nav [data-op=register]')
          await evaluate(
            `document.querySelector('dialog input[name=name]').value = 'Aspen'`,
          )
          await submitAndDismiss()
          await wait(
            'document.querySelector("nav").textContent.includes("Aspen")',
            'registered character in directory',
          )
        },
        async delayedRevocation(agent) {
          const member = '[data-member="' + agent + '"]'
          await click(member + ' summary')
          await click(member + ' [data-op=grant]')
          await hold('grant')
          await submitAndDismiss()
        },
        async delayedPairing(agent) {
          await click('nav [data-id="' + agent + '"]')
          await click('[data-op=pair]')
          await hold('pair')
          await submitAndDismiss()
        },
        async expiredRegistration() {
          await click('nav [data-op=register]')
          await evaluate(
            `document.querySelector('dialog input[name=name]').value = 'Aspen'`,
          )
          const view = await evaluate('sessionStorage.getItem("view")')
          await call('Network.deleteCookies', {
            name: '__Host-session',
            url: origin + '/',
          })
          await click('dialog button.primary')
          await wait(
            'document.querySelector("a[href*=login]")',
            'expired session',
          )
          await wait('!document.querySelector("dialog[open]")', 'closed form')
          assert.equal(await evaluate('sessionStorage.getItem("view")'), view)
        },
        async search(text, expected) {
          await evaluate(
            'document.querySelector("#find").value=' +
              JSON.stringify(text) +
              ';document.querySelector("#find").dispatchEvent(new Event("input",{bubbles:true}))',
          )
          await counts(expected)
        },
        async markReader() {
          await evaluate(`(() => {
            const field = document.querySelector('#find')
            field.focus()
            field.setSelectionRange(1, 3)
            const feed = document.querySelector('#feed')
            feed.scrollTop = 500
            const top = feed.getBoundingClientRect().top
            const row = [...feed.children].find(e => e.getBoundingClientRect().bottom > top)
            window.reader = {seq:row.dataset.seq, offset:row.getBoundingClientRect().top-top}
          })()`)
        },
        async checkReader() {
          await wait(
            `(() => {
            const field = document.querySelector('#find')
            const feed = document.querySelector('#feed')
            const row = feed.querySelector('[data-seq="' + window.reader.seq + '"]')
            return field === document.activeElement &&
              field.selectionStart === 1 && field.selectionEnd === 3 &&
              Math.abs(row.getBoundingClientRect().top - feed.getBoundingClientRect().top - window.reader.offset) < 2
          })()`,
            'search focus and reading position',
          )
        },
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
          await click('[data-op=inspect]')
          await wait('!document.querySelector("#inspect").hidden', 'inspector')
          await click('[data-op=lock]')
          await wait(
            '!document.querySelector("#inspect").textContent && !document.querySelector("#find").value',
            'clear inspector and search',
          )
          await counts(0)
          await click('[data-op=resume]')
          await counts(3)
          await click('[data-op=commands]')
          await wait('document.activeElement.id === "jump"', 'command focus')
          await click('[data-op=cancel]')
          await call('Input.dispatchKeyEvent', { type: 'keyDown', key: 'j' })
          await wait(
            'document.querySelector("article.current")',
            'keyboard inspection',
          )
          const before = await evaluate('performance.timeOrigin')
          await call('Page.reload')
          await wait('performance.timeOrigin!==' + before, 'reload')
          await counts(3)
        },
      }
    },
  }
}
