import { chromium } from 'playwright-core'
import { spawn } from 'node:child_process'
import assert from 'node:assert/strict'
import { once } from 'node:events'

const feed = spawn('scripts/localnet.sh', ['--feed'], { stdio: ['ignore', 'pipe', 'inherit'] })
const server = spawn(process.execPath, ['build/scripts/terminal.js', '--live', '--test'], {
  stdio: ['pipe', 'pipe', 'inherit'],
})
feed.stdout.pipe(server.stdin)
const done = once(feed, 'close')
let browser
try {
  const [line] = await once(server.stdout, 'data')
  browser = await chromium.launch({
    executablePath: process.env.CHROME_PATH || '/usr/bin/google-chrome',
    chromiumSandbox: true,
  })
  const page = await browser.newPage()
  await page.goto(line.toString().trim())
  page.setDefaultTimeout(90000)
  async function read(rev) {
    await page.waitForFunction(
      (r) =>
        !document.querySelector('#detail').hidden && document.querySelector('#revision').textContent === r,
      rev,
    )
    assert.equal(await page.textContent('#state'), 'Localnet')
    assert.equal(await page.textContent('#station'), 'Terminal 59')
    console.log('Localnet revision', rev)
    return JSON.parse(await page.textContent('pre')).publisher
  }
  async function blank() {
    await page.waitForSelector('#empty:visible')
    assert.equal(await page.textContent('#state'), 'Localnet')
    console.log('No active beacon')
  }
  const first = await read('01')
  await blank()
  assert.notEqual(first, await read('03'))
  await blank()
  assert.equal((await done)[0], 0)
  await page.getByText('Ended', { exact: true }).waitFor()
  console.log('Localnet terminal passed')
} finally {
  await browser?.close()
  await done
  server.kill()
}
