import { chromium } from 'playwright-core'
import assert from 'node:assert/strict'
import { pathToFileURL } from 'node:url'
import { createPublicKey, verify } from 'node:crypto'

const browser = await chromium.launch({executablePath:process.env.CHROME_PATH || '/usr/bin/google-chrome', chromiumSandbox:true})
try {
  const page = await browser.newPage()
  page.setDefaultTimeout(4500)
  const errors = [], requests = []
  page.on('pageerror', e => errors.push(e.message))
  const click = name => page.getByRole('button',{name,exact:true}).click()
  const status = label => page.locator('#status').getByText(label,{exact:true}).waitFor()
  const healthy = () => status('✓ Demo signature')
  const checkWidth = async () => assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  await page.context().setOffline(true)
  await page.goto(pathToFileURL('build/First-Signal.html').href)
  await healthy()
  const title = await page.textContent('h3')
  await click('Inspect signature in Builder →')
  await page.locator('summary').click()
  const packets = []
  for (let i = 0; i < 4; i++) {
    await page.selectOption('select',String(i))
    const {payload, signatures:[s]} = JSON.parse(await page.textContent('details pre'))
    const m = JSON.parse(Buffer.from(payload,'base64url'))
    const key = createPublicKey({format:'jwk',key:{crv:'Ed25519',kty:'OKP',
      x:Buffer.from(m.from.split(':')[2],'hex').toString('base64url')}})
    assert.ok(verify(null,Buffer.from(s.protected+'.'+payload),key,Buffer.from(s.signature,'base64url')))
    assert.equal(s.header.kid,m.from+'#key-1')
    if (i%2) {
      assert.equal(m.thid,packets[i-1].id)
      assert.deepEqual(m.to,[packets[i-1].from])
      assert.deepEqual(packets[i-1].to,[m.from])
    }
    packets.push(m)
  }
  assert.equal(packets[3].body.heading,title)
  assert.equal(packets[1].from,packets[3].from)
  await click('Agent')
  const agent = JSON.parse(await page.textContent('pre'))
  assert.deepEqual(agent.services,packets[3].body.services)
  assert.deepEqual(agent.permissions,[])
  await click('Rider')
  for (const [mode,reason] of [['expire','Outside validity window'],['tamper','Signature mismatch'],
      ['rotate','Unexpected signing key'],['offline','No answer received']]) {
    await page.click('[data-mode='+mode+']')
    await status(mode === 'offline' ? 'Offline' : 'Withheld')
    assert.equal(await page.textContent('h3'),reason)
    assert.equal(await page.locator('.tags').count(),0)
    await click('Agent')
    assert.equal(await page.locator('pre').count(),0)
    await click('Builder')
    assert.equal(await page.locator('option').count(),mode === 'offline' ? 1 : 4)
    await click('Rider')
    await page.click('[data-mode=retry]')
    await healthy()
    assert.equal(await page.textContent('h3'),title)
  }
  for (const width of [320,390,768,1280]) {
    await page.setViewportSize({width,height:840})
    for (const [i,part] of ['exchange','notes','signal'].entries()) {
      await page.locator('.station').nth(i).click()
      await healthy()
      assert.ok((await page.textContent('h3')).includes(part))
      await checkWidth()
      await click('Builder')
      await page.locator('summary').click()
      await checkWidth()
      await click('Rider')
    }
  }
  await page.context().setOffline(false)
  const project = 'https://example.invalid/stillchord/'
  await page.route('**/*',async route => {
    const url = route.request().url()
    requests.push(url)
    if (url !== project && url !== project+'Terminal-59.html') return route.abort()
    await route.fulfill({path:'build/pages/'+(url===project ? 'index.html' : 'Terminal-59.html'),contentType:'text/html'})
  })
  await page.goto(project)
  await healthy()
  await page.click('footer a')
  await page.waitForSelector('#detail:visible')
  assert.deepEqual(requests,[project,project+'Terminal-59.html'])
  assert.deepEqual(errors,[])
  console.log('Player Mail passed · independent signature checks, 3 views, 4 faults, offline, mobile and Pages')
} finally {
  await browser.close()
}
