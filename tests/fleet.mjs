import assert from 'node:assert/strict'
import { join } from 'node:path'
import { open } from '../client/sdk.mjs'
import { launchFleet } from '../tools/lab.mjs'
import { chrome } from './console.mjs'

export async function fleet(mobile = false) {
  const lab = await launchFleet()
  let browser
  try {
    browser = chrome(process.env.STILLCHORD_CHROME, lab.root, lab.origin)
    const { click, wait, evaluate } = await browser.tab(
      null,
      null,
      mobile,
      true,
    )
    const viewport = () =>
      wait('document.documentElement.scrollWidth <= innerWidth', 'viewport')
    const filter = (id) => '[data-op=fleet][data-id=' + id + ']'
    const count = (id, n) =>
      wait(
        `document.querySelector('${filter(id)}').innerText.match(/\\d+/)?.[0] === '${n}'`,
        id + ' count ' + n,
      )
    const rows = (...names) =>
      wait(
        `((rows) => rows.length === ${names.length} &&
          ${JSON.stringify(names)}.every(name => rows.some(row => row.innerText.includes(name))))
          ([...document.querySelectorAll('[data-radio]')])`,
        'radios ' + names.join(', '),
      )
    await click('a[href="/app"]')
    await click('a[href="/auth/login"]')
    await click('form button')
    await count('all', 6)
    await count('online', 1)
    await count('offline', 2)
    await count('setup', 2)
    await count('suspended', 1)
    await rows(
      'Pilot 101',
      'Cora Vale',
      'Lumen Ray',
      'Mira Sol',
      'Tess Bay',
      'Rowan Ash',
    )
    await viewport()
    await wait(
      `[...document.querySelectorAll('[data-channel-row]')].some(row =>
        row.innerText.includes('Survey') && row.innerText.includes('1 / 1 online'))`,
      'active Survey members only',
    )
    await click(filter('setup'))
    await rows('Mira Sol', 'Tess Bay')
    assert.ok(
      await evaluate(
        `[...document.querySelectorAll('[data-radio]')].some(row =>
          row.innerText.includes('Tess Bay') && row.innerText.includes('Code pending'))`,
      ),
    )
    await click(filter('online'))
    await click('[data-radio]')
    await click('[data-op=counts]')
    const prompt = await evaluate(
      'document.querySelector("dialog textarea").value',
    )
    assert.ok(
      prompt.includes('status --as ' + lab.pilots[0].id + ' --consumer NAME'),
    )
    assert.ok(prompt.includes('Do not read messages or acknowledge work'))
    await click('dialog [data-op=cancel]')
    await click('nav [data-id=overview]')
    await click(filter('offline'))
    await rows('Cora Vale', 'Lumen Ray')
    const radio = await open({ as: 'Cora Vale', home: join(lab.root, 'fleet') })
    try {
      await rows('Lumen Ray')
      await count('offline', 1)
      await count('online', 2)
      await click(filter('online'))
      await rows('Pilot 101', 'Cora Vale')
    } finally {
      await radio.close()
    }
    await rows('Pilot 101')
    await count('offline', 2)
    await count('online', 1)
    // Simulate a directory read failing while the event socket remains open.
    await evaluate(`window.originalFetch = window.fetch
      window.fetch = (url, opts) => url === '/api' ? Promise.reject(Error('Test outage')) : window.originalFetch(url,opts)`)
    await lab.pilots[0].api('rename', {
      agent: lab.pilots[0].id,
      name: 'Iris Vale',
    })
    await wait(
      'document.querySelector(".stale [role=status]")',
      'stale directory',
    )
    await evaluate('window.fetch=window.originalFetch')
    await click('[data-op=connect]')
    await wait('!document.querySelector(".stale")', 'refreshed directory')
    await rows('Iris Vale')
    await click(filter('all'))
    await click('[data-op=review]')
    await wait(
      `document.querySelector('#roster')?.offsetWidth &&
        document.querySelector('#roster').innerText.includes('Pilot 102') &&
        document.querySelector('#roster [data-op=approve]')`,
      'visible roster with Survey request',
    )
    await viewport()
    await click('nav [data-id=overview]')
    await click(filter('suspended'))
    await rows('Rowan Ash')
    await click('[data-radio]')
    await wait(
      `document.querySelector('[data-op=pair]')?.offsetWidth &&
        !document.querySelector('[data-op=prompt]')`,
      'suspended radio recovery',
    )
    await viewport()
    await click('[data-op=pair]')
    await wait(
      `document.querySelector('dialog[open] input[aria-label="Connection code"]')`,
      'replacement connection code',
    )
    await click('dialog [data-op=cancel]')
  } finally {
    await browser?.close()
    await lab.close()
  }
}
