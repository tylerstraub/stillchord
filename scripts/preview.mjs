// Repository social card. Reuse the terminal's original procedural artwork.
import { chromium } from 'playwright-core'
import { mkdirSync, readFileSync, statSync } from 'node:fs'
import { orbit } from '../terminal/orbit.js'

mkdirSync('build', { recursive: true })
const path = 'build/STILLCHORD-preview.png'
const logo = readFileSync('terminal/index.html', 'utf8').match(/<svg .*?<\/svg>/)[0]
const browser = await chromium.launch({
  executablePath: process.env.CHROME_PATH || '/usr/bin/google-chrome',
  chromiumSandbox: true,
})
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 640 }, offline: true })
  await page.setContent(`<!doctype html><meta charset="utf-8"><style>
    body { margin:0; color:#f2eee7; background:#0c0f12; font-family:Arial,sans-serif }
    canvas { position:absolute; height:640px; right:-335px; top:0 }
    main { position:relative; padding:102px 70px; height:640px; box-sizing:border-box;
      background:linear-gradient(90deg,#0c0f12 4%,#0c0f12ee 33%,transparent 78%) }
    header,footer { color:#ffa661; font: bold 22px 'Liberation Mono',monospace;
      letter-spacing:3px; display:flex; align-items:center; gap:20px }
    h1 { font-size:100px; letter-spacing:-3px; margin:68px 0 22px }
    p { font-size:36px; line-height:1.35; margin:0; color:#dedbd6 }
    footer { position:absolute; bottom:71px; font-size:18px; color:#b2b7bd }
    </style><canvas></canvas><main><header>${logo} TERMINAL 59</header>
    <h1>STILLCHORD</h1><p>Public notices and shared work<br>for Riders and agents.</p>
    <footer>EVE FRONTIER &nbsp; / &nbsp; COMMUNITY PROTOTYPE</footer></main>`)
  await page.evaluate(orbit, await page.locator('canvas').elementHandle())
  await page.screenshot({ path })
  if (statSync(path).size >= 1_000_000) throw Error('Social preview must be under 1 MB')
  console.log(path)
} finally {
  await browser.close()
}
