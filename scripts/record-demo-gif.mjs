// Records docs/demo.gif: a tour of the demo program, driven by Playwright.
// Needs the preview server (npm run build && npx vite preview --port 4173), ffmpeg on the PATH,
// and Playwright's Chromium and video recorder: npx playwright install chromium ffmpeg
//   node scripts/record-demo-gif.mjs
import { execFileSync } from 'node:child_process'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium } from '@playwright/test'

const base = process.env.BASE_URL ?? 'http://localhost:4173/project-management-central/'
const dir = mkdtempSync(join(tmpdir(), 'demo-gif-'))
const browser = await chromium.launch(process.env.PW_CHROMIUM_PATH ? { executablePath: process.env.PW_CHROMIUM_PATH } : {})
const size = { width: 1280, height: 800 }
const context = await browser.newContext({ viewport: size, recordVideo: { dir, size } })
const page = await context.newPage()
// A visible cursor, since the recording doesn't show the real one.
await page.addInitScript(() => {
  addEventListener('DOMContentLoaded', () => {
    const c = document.createElement('div')
    c.style.cssText = 'position:fixed;z-index:99999;width:18px;height:18px;border-radius:50%;background:rgba(220,60,40,.55);border:2px solid #fff;box-shadow:0 0 0 1px rgba(0,0,0,.3);pointer-events:none;transform:translate(-50%,-50%);left:-50px;top:-50px;transition:transform .1s'
    document.body.appendChild(c)
    addEventListener('mousemove', (e) => { c.style.left = `${e.clientX}px`; c.style.top = `${e.clientY}px` })
    addEventListener('mousedown', () => { c.style.transform = 'translate(-50%,-50%) scale(.7)' })
    addEventListener('mouseup', () => { c.style.transform = 'translate(-50%,-50%)' })
  })
})
await page.goto(`${base}?demo`)
await page.waitForTimeout(600)
await page.mouse.move(700, 450)
await page.waitForTimeout(2600)
const stops = page.getByRole('navigation', { name: 'Things to try' })
for (const [name, hold] of [['Program timeline', 2600], ['Gantt & critical path', 3000], ['RAID log', 2600], ['Earned value', 2800], ['Change requests', 2400], ['Status report', 3200]]) {
  const b = await stops.getByRole('button', { name }).boundingBox()
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2, { steps: 12 })
  await page.waitForTimeout(150)
  await page.mouse.click(b.x + b.width / 2, b.y + b.height / 2)
  await page.mouse.move(b.x + b.width / 2 + 40, b.y + 260, { steps: 10 })
  await page.waitForTimeout(hold)
}
await context.close()
await browser.close()

const video = await page.video().path()
const palette = join(dir, 'palette.png')
const filters = 'fps=8,scale=960:-1:flags=lanczos'
// Skips the blank first second while the page loads.
execFileSync('ffmpeg', ['-loglevel', 'error', '-y', '-ss', '1.1', '-i', video, '-vf', `${filters},palettegen=max_colors=96:stats_mode=diff`, palette])
execFileSync('ffmpeg', ['-loglevel', 'error', '-y', '-ss', '1.1', '-i', video, '-i', palette, '-lavfi', `${filters}[x];[x][1:v]paletteuse=dither=bayer:bayer_scale=4:diff_mode=rectangle`, 'docs/demo.gif'])
console.log('Wrote docs/demo.gif')
