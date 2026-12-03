// Public links (docs/sharing.md) in the test env: a page shared from its ⋯ menu (the dialog's switch,
// the full link, Copy link, an expiry), the "Shared" mark and the menu's "On", the page read at
// /s/<code> by a fresh browser with no cookies (title and text, no script), Settings › Shared pages,
// the dialog and the settings row at phone width with no button text cut and no sideways scroll,
// a dialog left open while someone else stops the link (changing its expiry keeps it off, no new
// link), then Stop sharing: the mark goes and the link says "no longer shared".
//   node share.mjs [chromium|webkit] [base]        MODE=json: the replica turned off (HTTP mode)
//   SETTINGS=0 skips Settings (it stalls in headless WebKit here, as in startpage.mjs)
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { chromium, webkit } from 'playwright'

const engine = process.argv[2] ?? 'chromium'
const base = process.argv[3] ?? 'http://127.0.0.1:5183'
if (!/^http:\/\/127\.0\.0\.1:518[34]$/.test(base)) throw new Error(`not the test env: ${base}`)
const shots = mkdtempSync(path.join(tmpdir(), 'vasta-share-'))

const options = { viewport: { width: 1400, height: 900 }, locale: 'en-US', timezoneId: 'America/Toronto' }
const launched = engine === 'webkit' ? undefined : await chromium.launch()
const context = launched ? await launched.newContext(options) : await webkit.launchPersistentContext(mkdtempSync(path.join(tmpdir(), 'vasta-share-')), options)
const browser = launched ?? context
if (process.env.MODE === 'json') await context.addInitScript(() => localStorage.setItem('vasta.replica', 'off'))
// The clipboard needs permissions the engines grant differently; keep what is copied instead.
await context.addInitScript(() => {
  if (navigator.clipboard) navigator.clipboard.writeText = async (text) => void (window.__copied = text)
})
const page = context.pages()[0] ?? (await context.newPage())
const problems = []
page.on('console', (m) => m.type() === 'error' && !/401|404|409|TextSelection endpoint|due to access control checks/.test(m.text()) && problems.push(`${m.type()}: ${m.text()}`))
page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`))
setTimeout(() => (console.log('timed out'), process.exit(1)), 180000).unref()
const step = (name) => console.log(`• ${name}`)
const fail = async (message) => {
  console.log(problems.join('\n'))
  await page.screenshot({ path: path.join(shots, `${engine}-FAIL.png`) })
  console.log('screenshots:', shots)
  throw new Error(message)
}
const headers = { 'x-requested-with': 'vasta' }
const get = async (url) => (await page.request.get(`${base}${url}`)).json()
const post = async (url, data) => (await page.request.post(`${base}${url}`, { headers, data })).json()

await page.goto(base)
await page.fill('#login-username', 'tester')
await page.fill('#login-password', 'test-password')
await page.click('button[type=submit]')
await page.waitForSelector('nav', { timeout: 30000 })
// Let the home page's lazy route and data finish: leaving early makes WebKit cancel its module load.
await page.locator('main').getByText('Loading…').waitFor({ state: 'detached' }).catch(() => {})
await page.waitForTimeout(1000)

const tag = `${engine}${process.env.MODE ?? ''}-${Date.now() % 100000}`
const space = (await get('/api/spaces'))[0]
const pageType = (await get(`/api/spaces/${space.id}`)).types.find((t) => t.system === 'page')
for (const old of await get(`/api/spaces/${space.id}/search?q=ShareCheck&limit=20`)) await page.request.delete(`${base}/api/objects/${old.id}`, { headers })
const title = `ShareCheck ${tag} <b>&</b>`
const body = { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Read me without an account.' }] }] }
const created = await post('/api/objects', { typeId: pageType.id, title, content: { body } })

// ---------------------------------------------------------------------------
step('share the page from its ⋯ menu')
await page.goto(`${base}/o/${created.id}`)
await page.waitForSelector('textarea[data-large-text]')
await page.locator('main').getByText('Loading…').waitFor({ state: 'detached' }).catch(() => {})
if (await page.locator('[data-shared-mark]').count()) await fail('a mark before sharing')
await page.click('button[title="More"]')
const menuRow = page.locator('[data-share-menu]')
await menuRow.waitFor()
if ((await menuRow.textContent()).trim() !== 'Share publicly…') await fail(`menu row: ${await menuRow.textContent()}`)
await menuRow.click()
const dialog = page.locator('[data-share-dialog]')
await dialog.waitFor()
await dialog.getByText('Anyone with the link can read this page. No account needed.').waitFor()
await dialog.getByText('Public link is off').waitFor()
await dialog.getByText('Only this page is shared: its title, cover, text and pictures.', { exact: false }).waitFor()
if (await dialog.locator('[data-share-stop]').count()) await fail('Stop sharing while off')
await dialog.locator('[data-share-switch]').click()
await dialog.getByText('Public link is on').waitFor()
let link = (await dialog.locator('[data-share-link]').textContent()).trim()
if (!new RegExp(`^${base.replace(/\./g, '\\.')}/s/[A-Za-z0-9_-]{32}$`).test(link)) await fail(`link: ${link}`)
if ((await dialog.locator('[data-share-switch]').getAttribute('aria-checked')) !== 'true') await fail('switch not checked')
if ((await dialog.locator('[data-expiry="never"]').getAttribute('aria-pressed')) !== 'true') await fail('Never not chosen')
await dialog.getByText('Pictures are shared as the original files, including any location saved in them.').waitFor()
await dialog.locator('[data-share-copy]').click()
if ((await page.evaluate(() => window.__copied)) !== link) await fail(`copied ${await page.evaluate(() => window.__copied)}`)
if ((await dialog.locator('[data-share-open]').getAttribute('href')) !== link) await fail('Open shared page goes elsewhere')

step('an expiry: In 7 days, then Never again')
await dialog.locator('[data-expiry="7"]').click()
await dialog.locator('[data-share-stops]').waitFor()
if (!/^Stops working \w{3} \d{1,2}, \d{4}$/.test((await dialog.locator('[data-share-stops]').textContent()).trim())) await fail(`stops: ${await dialog.locator('[data-share-stops]').textContent()}`)
const answer = await get(`/api/objects/${created.id}/share`)
if (!answer?.expiresAt || `${base}/s/${answer.code}` !== link) await fail(`server: ${JSON.stringify(answer)}`)
await dialog.locator('[data-expiry="never"]').click()
await dialog.locator('[data-share-stops]').waitFor({ state: 'detached' })

step('a dialog left open after someone else stopped the link: a new expiry keeps it off')
await page.request.delete(`${base}/api/objects/${created.id}/share`, { headers })
await dialog.locator('[data-expiry="30"]').click()
await dialog.getByText('Public link is off').waitFor()
if ((await get(`/api/objects/${created.id}/share`)) !== null) await fail('a stale dialog published a new link')
if (await dialog.locator('[data-share-error]').count()) await fail('an error after a change to a stopped link')
await dialog.locator('[data-share-switch]').click()
await dialog.getByText('Public link is on').waitFor()
const relink = (await dialog.locator('[data-share-link]').textContent()).trim()
if (relink === link) await fail('the stopped link came back')
link = relink
await page.screenshot({ path: path.join(shots, `${engine}-dialog.png`) })
await dialog.locator('[data-share-close]').click()
await dialog.waitFor({ state: 'detached' })

step('the Shared mark, and On in the menu')
const mark = page.locator('[data-shared-mark]')
await mark.waitFor()
if ((await mark.textContent()).trim() !== 'Shared') await fail(`mark: ${await mark.textContent()}`)
await page.click('button[title="More"]')
await page.locator('[data-share-menu]', { hasText: 'On' }).waitFor()
await page.keyboard.press('Escape')
await mark.click()
await dialog.getByText('Public link is on').waitFor()
await dialog.locator('[data-share-close]').click()

step('a fresh browser with no cookies reads the page')
const readerBrowser = await (engine === 'webkit' ? webkit : chromium).launch()
const reader = await (await readerBrowser.newContext({ viewport: { width: 390, height: 844 } })).newPage()
const opened = await reader.goto(link)
if (opened.status() !== 200) await fail(`reader got ${opened.status()}`)
if ((await reader.locator('h1').textContent()) !== title) await fail(`reader title: ${await reader.locator('h1').textContent()}`)
await reader.getByText('Read me without an account.').waitFor()
await reader.getByText('Shared from Vasta · read-only').waitFor()
if ((await reader.locator('script').count()) || (await reader.locator('b').count())) await fail('script or raw HTML on the shared page')
if (await reader.evaluate(() => document.documentElement.scrollWidth > window.innerWidth)) await fail('the shared page scrolls sideways on a phone')
await reader.screenshot({ path: path.join(shots, `${engine}-reader.png`), fullPage: true })

const settings = process.env.SETTINGS !== '0'
const row = page.locator('#shared-pages [data-share-row]', { hasText: title })
if (settings) {
  step('Settings › Shared pages lists it')
  await page.goto(`${base}/settings`)
  await row.waitFor()
  await row.getByText(/^Shared by .+ on \w{3} \d{1,2}, \d{4} · never expires$/).waitFor()
}

step('phone width: no button text cut, no sideways scroll')
await page.setViewportSize({ width: 390, height: 844 })
/** Buttons whose text does not fit, or that run off the screen. */
const cut = (scope) =>
  scope.evaluate((root) =>
    [...root.querySelectorAll('button, a')]
      .filter((el) => el.offsetParent !== null)
      .filter((el) => {
        const box = el.getBoundingClientRect()
        return el.scrollWidth > el.clientWidth + 1 || box.left < -0.5 || box.right > window.innerWidth + 0.5
      })
      .map((el) => el.textContent.trim())
  )
if (settings) {
  await page.reload()
  await row.waitFor()
  await row.scrollIntoViewIfNeeded()
  await page.waitForTimeout(400)
  const settingsCut = await cut(row)
  if (settingsCut.length) await fail(`cut in Settings: ${settingsCut}`)
  await page.screenshot({ path: path.join(shots, `${engine}-settings-phone.png`) })
}
await page.goto(`${base}/o/${created.id}`)
await page.waitForSelector('textarea[data-large-text]')
await mark.waitFor()
await mark.click()
await dialog.getByText('Public link is on').waitFor()
await page.waitForTimeout(400)
const dialogCut = await cut(dialog)
if (dialogCut.length) await fail(`cut in the dialog: ${dialogCut}`)
if (await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth)) await fail('the app scrolls sideways')
const linkBox = await dialog.locator('[data-share-link]').boundingBox()
if (!linkBox || linkBox.x + linkBox.width > 390.5) await fail('the link runs off the screen')
await page.screenshot({ path: path.join(shots, `${engine}-dialog-phone.png`) })

step('Stop sharing: the mark goes, the link says no longer shared')
await dialog.locator('[data-share-stop]').click()
await page.locator('form', { hasText: 'Stop sharing this page?' }).locator('button[type=submit]').click()
await dialog.getByText('Public link is off').waitFor()
await dialog.locator('[data-share-close]').click()
await mark.waitFor({ state: 'detached' })
const gone = await reader.goto(link)
if (gone.status() !== 404) await fail(`stopped link answered ${gone.status()}`)
await reader.getByText('This page is no longer shared.').waitFor()
if ((await get(`/api/objects/${created.id}/share`)) !== null) await fail('still shared on the server')

await page.request.delete(`${base}/api/objects/${created.id}`, { headers })
if (problems.length) await fail(`console: ${problems.join('\n')}`)
await readerBrowser.close()
await browser.close()
console.log(`\nAll share checks passed for ${engine} (screenshots: ${shots}).`)
