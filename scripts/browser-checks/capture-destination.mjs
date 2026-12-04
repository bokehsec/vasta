// Where quick capture says a capture goes, for each setting of Settings › Desktop app ("Add quick
// captures to the daily note", "Show quick captures in the inbox"): the dialog's hint, a "/Page …"
// line's preview, the capture panel's preview and the notice after saving name today's note, the
// inbox or only the space, and the capture is where they say. As the desktop app (its globals
// faked), since only it opens quick capture.
//   node capture-destination.mjs [base]      MODE=json: with the replica turned off (HTTP mode)
import { chromium } from 'playwright'

const base = process.argv[2] ?? 'http://127.0.0.1:5183'
if (!/^http:\/\/127\.0\.0\.1:518[34]$/.test(base)) throw new Error(`not the test env: ${base}`)
const browser = await chromium.launch()
const context = await browser.newContext({ locale: 'en-US' })
await context.addInitScript((json) => {
  if (json) localStorage.setItem('vasta.replica', 'off')
  window.__VASTA_DESKTOP__ = { version: '0.4.1', shortcut: 'CommandOrControl+Shift+Space', updates: '', setShortcut: true }
  window.panelAnswers = []
  window.__TAURI_INTERNALS__ = { invoke: async (command, args) => (command === 'capture_suggestions' && window.panelAnswers.push(args.answer), null) }
}, process.env.MODE === 'json')
const page = await context.newPage()
const problems = []
page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`))
const clean = (text) => (text ?? '').replace(/\s+/g, ' ').trim()
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const get = async (path) => (await page.request.get(`${base}${path}`)).json()
async function until(check, what, timeout = 10000) {
  const start = Date.now()
  for (;;) {
    const value = await check()
    if (value) return value
    if (Date.now() - start > timeout) throw new Error(`timed out: ${what}`)
    await sleep(200)
  }
}

await page.goto(base)
await page.fill('#login-username', 'tester')
await page.fill('#login-password', 'test-password')
await page.click('button[type=submit]')
await page.waitForSelector('nav', { state: 'attached', timeout: 30000 })

const field = page.locator('textarea[placeholder*="/ for an object"]')
const hint = page.locator('[role=dialog] p.text-xs.text-ink-faint')
const preview = page.locator('[data-testid=capture-preview]')
const day = new Date().toLocaleDateString('sv')
const tag = Date.now() % 100000
const failures = []
const expect = (ok, what) => {
  console.log(`  ${ok ? 'ok' : 'WRONG'}: ${what}`)
  if (!ok) failures.push(what)
}

// [daily, inbox] → what each text must say.
const cases = [
  [false, false, 'Saved as a page in', ', in ', 'in '],
  [false, true, 'Goes to the inbox of', ', in the inbox of', 'in the inbox of'],
  [true, false, 'Goes to today’s note in', ', in today’s note in', 'in today’s note in'],
  [true, true, 'Goes to today’s note in', ', in today’s note in', 'in today’s note in'],
]
for (const [daily, inbox, hintText, previewText, noticeText] of cases) {
  console.log(`• daily note ${daily ? 'on' : 'off'}, inbox ${inbox ? 'on' : 'off'}`)
  await page.evaluate(([daily, inbox]) => {
    localStorage.setItem('vasta.capture-daily', daily ? '1' : '0')
    localStorage.setItem('vasta.capture-inbox', inbox ? '1' : '0')
  }, [daily, inbox])
  await page.goto(base)
  await page.waitForSelector('nav', { state: 'attached', timeout: 30000 })
  await sleep(1000)
  // The capture space: the open one, as none is set in the test data.
  const open = await page.evaluate(() => localStorage.getItem('vasta.space'))
  const space = (await get('/api/spaces')).find((s) => s.id === open)
  await page.evaluate(() => window.dispatchEvent(new Event('vasta:capture')))
  await field.waitFor()
  const shownHint = clean(await hint.textContent())
  expect(shownHint.startsWith(hintText), `hint "${shownHint}"`)

  const pageName = (await get(`/api/spaces/${space.id}`)).types.find((t) => t.system === 'page').name
  await field.fill(`/${pageName} Preview ${tag}`)
  const shownPreview = clean(await until(async () => (await preview.count()) && (await preview.textContent()), 'the preview'))
  expect(shownPreview.includes(`${previewText}`) && (daily || !shownPreview.includes('today’s note')) && (inbox || daily || !shownPreview.includes('inbox')), `preview "${shownPreview}"`)

  const answers = await page.evaluate(() => window.panelAnswers.length)
  await page.evaluate((text) => window.dispatchEvent(new CustomEvent('vasta:capture-suggest', { detail: { text, cursor: text.length, seq: 1 } })), `/${pageName} Panel ${tag}`)
  const panel = clean(await until(async () => (await page.evaluate((from) => window.panelAnswers[from]?.preview, answers)), 'the panel preview'))
  expect(panel.includes(previewText) && (daily || !panel.includes('today’s note')) && (inbox || daily || !panel.includes('inbox')), `panel preview "${panel}"`)

  const text = `Plain ${daily ? 'daily' : 'nodaily'} ${inbox ? 'inbox' : 'noinbox'} ${tag}`
  await field.fill(text)
  await page.keyboard.press('Enter')
  await field.waitFor({ state: 'detached' })
  const toast = clean(await until(async () => (await page.locator('[role=status]').allTextContents()).find((t) => t.includes('Captured') || t.includes(' in ')), 'the notice'))
  expect(toast.includes(noticeText) && (daily || !toast.includes('today’s note')) && (inbox || daily || !toast.includes('inbox')), `notice "${toast}"`)

  // Where it went.
  await sleep(1000)
  const capturedIn = (await get('/api/spaces')).map((s) => s.id)
  let where = 'nowhere'
  for (const id of capturedIn) {
    const items = (await get(`/api/spaces/${id}/inbox?today=${day}`)).items ?? []
    const item = items.find((i) => JSON.stringify(i).includes(text))
    if (item) where = (await get(`/api/objects/${item.noteId}`)).typeId.startsWith('daily-note') ? 'daily+inbox' : 'inbox page'
    const found = (await get(`/api/spaces/${id}/search?q=${encodeURIComponent(text)}&limit=5`)).find((o) => o.title === text)
    if (found && where === 'nowhere') where = 'page'
  }
  if (where === 'nowhere') {
    const note = await (await page.request.post(`${base}/api/spaces/${space.id}/daily-notes/${day}`, { headers: { 'x-requested-with': 'vasta' }, data: {} })).json()
    if (JSON.stringify(note.content).includes(text)) where = 'daily'
  }
  const expected = daily ? (inbox ? 'daily+inbox' : 'daily') : inbox ? 'inbox page' : 'page'
  expect(where === expected, `went to ${where} (expected ${expected})`)
}

await browser.close()
if (problems.length) failures.push(...problems)
if (failures.length) throw new Error(`${failures.length} wrong:\n${failures.join('\n')}`)
console.log('ok')
