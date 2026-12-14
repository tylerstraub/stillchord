import { chromium } from 'playwright-core'
import { spawn } from 'node:child_process'
import assert from 'node:assert/strict'
import { pathToFileURL } from 'node:url'
import { once } from 'node:events'

const server = spawn(process.execPath, ['build/scripts/terminal.js', '--test'], {
  stdio: ['ignore', 'pipe', 'inherit'],
})
let browser
try {
  const [line] = await once(server.stdout, 'data')
  const base = line.toString().trim()
  browser = await chromium.launch({
    executablePath: process.env.CHROME_PATH || '/usr/bin/google-chrome',
    chromiumSandbox: true,
  })
  const page = await browser.newPage({ viewport: { width: 1440, height: 940 } })
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.setDefaultTimeout(4000)
  await page.goto(base)
  const click = (selector) => page.locator(selector).first().click()
  await page.waitForSelector('#detail:visible')
  assert.equal(await page.textContent('#station'), 'Terminal 59')
  if (process.env.PREVIEW) await page.screenshot({ path: process.env.PREVIEW, fullPage: true })
  await click('#save')
  await click('#views button:last-child')
  const payload = JSON.parse(await page.textContent('pre'))
  assert.deepEqual(payload.services, ['market.buy_orders', 'freight.inquiries'])
  assert.ok(!('body' in payload))
  await page.reload()
  await click('#filters button:last-child')
  await page.waitForSelector('.row')
  assert.equal(await page.locator('.row').count(), 1)
  await click('#read')
  await click('#filters button:nth-child(2)')
  assert.equal(await page.locator('.row').count(), 6)
  await page.fill('input', 'cinder')
  assert.equal(await page.locator('.row').count(), 1)
  await click('.row')
  assert.equal(await page.textContent('#station'), 'Cinder Relay')
  await page.setViewportSize({ width: 375, height: 800 })
  await click('#back')
  await page.fill('input', '')
  await click('#filters button:first-child')
  await click('.row')
  assert.ok(await page.locator('#detail').isVisible())
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  await page.context().setOffline(true)
  await page.goto(pathToFileURL('build/Terminal-59.html').href)
  await page.waitForSelector('.row')
  assert.equal(await page.locator('.row').count(), 6)
  await click('.row')
  await click('#views button:last-child')
  assert.ok((await page.textContent('pre')).includes('market.buy_orders'))
  await click('#back')
  await page.getByText('Drift Observatory', {exact: true}).first().click()
  const observatory = JSON.parse(await page.textContent('pre'))
  assert.deepEqual(observatory.services, [])
  assert.ok(!('body' in observatory))
  await click('#views button:first-child')
  assert.match(await page.textContent('#body'), /three notes/)
  // Serve the actual Pages artifact at a project subpath, entirely in memory.
  await page.context().setOffline(false)
  const project = 'https://example.invalid/stillchord/Terminal-59.html'
  const requests = []
  await page.route('**/*', async (route) => {
    const url = route.request().url()
    requests.push(url)
    if (url !== project) return route.abort()
    await route.fulfill({ path: 'build/pages/Terminal-59.html', contentType: 'text/html' })
  })
  await page.setViewportSize({ width: 1280, height: 800 })
  await page.goto(project)
  await page.waitForSelector('#detail:visible')
  assert.equal(await page.textContent('#state'), 'Demo feed')
  assert.match(await page.getAttribute('link[rel="icon"]', 'href'), /^data:image\/svg\+xml,/)
  assert.match(await page.getAttribute('meta[property="og:image"]', 'content'), /\/stillchord\/preview\.png$/)
  assert.equal(await page.locator('.row').count(), 6)
  await click('#views button:last-child')
  assert.ok(JSON.parse(await page.textContent('pre')).services.includes('freight.inquiries'))
  await click('#save')
  await page.reload()
  await click('#filters button:last-child')
  await page.waitForSelector('.row')
  assert.equal(await page.locator('.row').count(), 1)
  assert.deepEqual(requests, [project, project])
  assert.deepEqual(errors, [])
  console.log('Browser passed: inbox, agent, saved state, filters, search, mobile, Pages subpath')
} finally {
  await browser?.close()
  server.kill()
}
