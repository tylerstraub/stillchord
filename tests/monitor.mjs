import assert from 'node:assert/strict'
import { Radio } from '../client/sdk.mjs'
import { launch, until } from '../tools/lab.mjs'
import { chrome } from './console.mjs'

export async function monitor(mobile = false) {
  const lab = await launch(3)
  let browser
  try {
    const { channel } = lab
    const [operator, scout, lead] = lab.pilots.map(
      ({ id, home }) => new Radio({ character: id, home }),
    )
    const received = (radio, id) =>
      until(async () =>
        (await radio.history(channel, { limit: 20 })).items.some(
          (m) => m.id === id,
        ),
      )
    const older = 14
    for (let i = 0; i < older; i++)
      await (i % 2 ? scout : lead).broadcast(channel, 'Tracking sector ' + i)
    await scout.hail(channel, [operator.character], 'Routine check')
    const report =
      'Relay survey. ' + 'Beacon stable. '.repeat(40) + 'Confirm pickup.'
    const group = await lead.hail(
      channel,
      [operator.character, scout.character],
      report,
      { attention: true },
    )
    await received(scout, group.data.id)
    await scout.reply(channel, group.data.id, 'Pickup confirmed', {
      to: lead.character,
    })
    const other = await lead.hail(channel, [scout.character], 'Check east', {
      attention: true,
    })
    await received(operator, other.data.id)

    browser = chrome(process.env.STILLCHORD_CHROME, lab.root, lab.origin)
    const { click, wait, evaluate } = await browser.tab(
      null,
      null,
      mobile,
      true,
    )
    const count = (n) =>
      wait(
        `document.querySelectorAll('#feed article').length === ${n}`,
        'traffic count ' + n,
      )
    const groupOnly = async () => {
      await count(1)
      await wait(
        `document.querySelector('#feed article').innerText.includes('Relay survey')`,
        'group hail to Pilot 101',
      )
    }
    await click('a[href="/app"]')
    await click('a[href="/auth/login"]')
    await click('form button')
    await click('nav [data-id="' + channel + '"]')
    await wait('document.querySelector("#coverage.live")', 'live status')
    await count(older + 4)
    await click('[data-op=filter][data-id=attention]')
    await count(2)
    await click('[data-op=mine]')
    await groupOnly()
    await click('#feed [data-op=inspect]')
    await wait(
      `document.querySelector('#inspect').innerText.includes(${JSON.stringify(report)}) &&
        document.documentElement.scrollWidth <= innerWidth`,
      'complete group report in inspector',
    )
    await click('[data-op=reviewMessage]')
    const prompt = await evaluate(
      'document.querySelector("dialog textarea").value',
    )
    assert.ok(prompt.includes(lab.origin.replace('http:', 'ws:')))
    assert.ok(
      prompt.includes(
        'message --as ' +
          operator.character +
          ' --channel ' +
          channel +
          ' --json -- ' +
          group.data.id,
      ),
    )
    assert.ok(prompt.includes('Confirm sequence ' + group.data.seq))
    assert.ok(!prompt.includes('Beacon stable'))
    await click('dialog [data-op=cancel]')
    await click('#inspect [data-op=related]')
    await count(2)
    await wait(
      `document.querySelector('#feed').innerText.includes('Relay survey') &&
        document.querySelector('#feed').innerText.includes('Pickup confirmed')`,
      'group hail and linked reply outside both filters',
    )
    assert.equal(
      await evaluate(
        'document.querySelectorAll("#feed [data-op=related]").length',
      ),
      0,
    )
    await click('[data-op=back]')
    await groupOnly()
    await click('[data-op=mine]')
    await count(2)
    await click('[data-op=filter][data-id=all]')
    await count(older + 4)

    await evaluate(`(() => {
      const feed = document.querySelector('#feed')
      feed.addEventListener('scroll', () => { window.readerMoved = true }, { once: true })
      feed.scrollTop = (feed.scrollHeight - feed.clientHeight) / 2
    })()`)
    const feed = 'document.querySelector("#feed")'
    const newest = 'document.querySelector("[data-op=newest]")?.offsetWidth'
    await wait(
      `window.readerMoved && ${feed}.scrollTop > 0 && !${newest}`,
      'reading older traffic',
    )
    const anchor = `(() => {
      const feed = document.querySelector('#feed')
      const top = feed.getBoundingClientRect().top
      const first = [...feed.children].find(row=>row.getBoundingClientRect().bottom>top)
      return [first.dataset.seq,first.getBoundingClientRect().top-top]
    })()`
    const before = await evaluate(anchor)
    await scout.broadcast(channel, 'Relay clear')
    await count(older + 5)
    await wait(`${feed}.scrollTop > 0 && ${newest}`, 'new traffic available')
    const after = await evaluate(anchor)
    assert.equal(after[0], before[0])
    assert.ok(Math.abs(after[1] - before[1]) < 2)
    await click('[data-op=newest]')
    await wait(
      `${feed}.scrollTop === 0 && !${newest} &&
        ${feed}.firstElementChild.innerText.includes('Relay clear')`,
      'back at newest message',
    )
    await click('#feed [data-op=inspect]')
    await wait(
      `document.querySelector('#inspect').innerText.includes('Relay clear')`,
      'inspect live message',
    )
    await click('[data-op=lock]')
    await count(0)
    await wait(
      `!document.querySelector('#inspect').textContent && !${newest} &&
        document.querySelector('[data-op=resume]')`,
      'paused monitor cleared',
    )
  } finally {
    await browser?.close()
    await lab.close()
  }
}
