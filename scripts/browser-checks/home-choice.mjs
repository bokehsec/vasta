// Home with a chosen page (lib/home.ts): with no choice every way to Home opens the person's own
// Home page (an ordinary page with its widgets); "Use as Home" on a dashboard (the house button on
// its bar) makes the sidebar's Home row (raised), G H, Ctrl+` (⌘` on a Mac), the phone bar's Home
// (marked) and the start page "/" open the dashboard; the house button again, or Settings › Home ›
// "Use my own Home page", gives the own Home page back, unchanged; a chosen dashboard moved to the
// trash leaves Home on the own Home page, without an error.
//   node home-choice.mjs [chromium|webkit] [base]
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { chromium, webkit } from 'playwright'

const engine = process.argv[2] ?? 'chromium'
const base = process.argv[3] ?? 'http://127.0.0.1:5183'
if (!/^http:\/\/127\.0\.0\.1:518[34]$/.test(base)) throw new Error(`not the test env: ${base}`)

const desktop = { viewport: { width: 1400, height: 900 }, locale: 'en-US', timezoneId: 'America/Toronto' }
const phone = { viewport: { width: 390, height: 844 }, hasTouch: true, ...(engine === 'webkit' ? {} : { isMobile: true }), locale: 'en-US', timezoneId: 'America/Toronto' }
const launched = engine === 'webkit' ? undefined : await chromium.launch()
const open = (options) => (launched ? launched.newContext(options) : webkit.launchPersistentContext(mkdtempSync(path.join(tmpdir(), 'vasta-home-choice-')), options))
const context = await open(desktop)
const page = context.pages()[0] ?? (await context.newPage())
const problems = []
const watch = (p) => {
  p.on('console', (m) => (m.type() === 'error' || m.type() === 'warning') && !/401|TextSelection endpoint|due to access control checks/.test(m.text()) && problems.push(`${m.type()}: ${m.text()}`))
  p.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`))
}
watch(page)
// A Home page just made on the device is asked about its public link before it reaches the server:
// that 404 is expected (lib/shares.ts loadShare stays quiet); any other is a problem.
let shareMisses = 0
page.on('response', (r) => r.status() === 404 && (/\/api\/objects\/[^/]+\/share$/.test(new URL(r.url()).pathname) ? shareMisses++ : problems.push(`404: ${r.url()}`)))
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const step = (name) => console.log(`• ${name}`)
let current = page
async function until(check, what, timeout = 15000) {
  const start = Date.now()
  for (;;) {
    const value = await check()
    if (value) return value
    if (Date.now() - start > timeout) {
      console.log(problems.join('\n'))
      const shot = path.join(tmpdir(), `vasta-home-choice-${engine}.png`)
      await current.screenshot({ path: shot })
      console.log('screenshot:', shot, 'at', current.url())
      throw new Error(`timed out: ${what}`)
    }
    await sleep(200)
  }
}
const headers = { 'x-requested-with': 'vasta' }
const get = async (url) => (await page.request.get(`${base}${url}`)).json()
const post = async (url, data) => (await page.request.post(`${base}${url}`, { headers, data })).json()
const put = async (url, data) => (await page.request.put(`${base}${url}`, { headers, data })).json()

async function login(p) {
  await p.goto(base)
  await p.fill('#login-username', 'tester')
  await p.fill('#login-password', 'test-password')
  await p.click('button[type=submit]')
  await p.waitForSelector('nav', { timeout: 30000 })
}
await login(page)

// A space of its own, no Home chosen in it yet: what opens is known.
const tag = `${engine}-${Date.now() % 100000}`
const spaceName = `Home ${tag}`
const space = await post('/api/spaces', { name: spaceName })
await put('/api/auth/me', { home: { spaceId: space.id, objectId: null } })
const dashboardType = (await get(`/api/spaces/${space.id}`)).types.find((t) => t.system === 'dashboard')
const dashboard = await post('/api/objects', { typeId: dashboardType.id, title: `Board ${tag}` })
const chosenHome = async () => (await get('/api/auth/me')).home?.[space.id] ?? null

/** Make the space the open one on this device (a device takes a moment to hear of a new space). */
async function enter(p) {
  await p.evaluate((id) => localStorage.setItem(Object.keys(localStorage).find((k) => /^vasta\.device\..+\.last-space$/.test(k)), JSON.stringify(id)), space.id)
  await until(async () => {
    await p.goto(`${base}/calendar`).catch(() => {})
    await p.waitForSelector('nav')
    if (await p.locator('aside').getByText(spaceName).count()) return true
    await p.locator('aside button[title="Spaces and account"]').click({ force: true })
    const row = p.locator('[role=menu]').getByText(spaceName)
    if (!(await row.count())) return false
    await row.click()
    await p.locator('aside').getByText(spaceName).waitFor({ state: 'attached' })
    return true
  }, 'the test space open')
}

const pathOf = (p) => new URL(p.url()).pathname
const homeRow = () => page.locator('aside button[title^="Home ("]')
const raised = async () => /\bshadow-sm\b/.test((await homeRow().getAttribute('class')) ?? '')
/** From another place, one way to Home lands on `expected`. */
async function lands(how, expected, what) {
  await page.goto(`${base}/calendar`)
  await page.waitForSelector('nav')
  await sleep(300)
  await how()
  await until(() => pathOf(page) === expected, `${what}: ${expected}`)
}
const ways = {
  'sidebar Home row': () => homeRow().click(),
  'G H': async () => {
    await page.locator('main').click({ position: { x: 5, y: 5 } }).catch(() => {})
    await page.keyboard.press('Escape')
    await page.keyboard.press('g')
    await page.keyboard.press('h')
  },
  'Ctrl+`': () => page.keyboard.press('Control+Backquote'),
  'start page /': () => page.goto(`${base}/`),
}
async function allOpen(expected, label) {
  for (const [name, how] of Object.entries(ways)) {
    await lands(how, expected, `${name} opens ${label}`)
    console.log(`  ${name} → ${label}`)
  }
  await until(raised, `the sidebar Home row raised on ${label}`)
}
const noErrorShown = async () => {
  const shown = (await page.locator('[role=alert]').allInnerTexts()).filter((text) => text.trim())
  if (shown.length) throw new Error(`an error shows: ${shown.join(' | ')}`)
}

await enter(page)

step('no choice: Home is the own Home page, with its widgets')
await page.goto(`${base}/`)
const own = await until(async () => {
  const id = /^\/o\/(.+)$/.exec(pathOf(page))?.[1]
  return id && id !== dashboard.id ? id : undefined
}, 'the own Home page opens')
// (A page made on the device reaches the server a moment later.)
const ownPage = await until(async () => {
  const object = await get(`/api/objects/${own}`)
  return object.typeId ? object : undefined
}, 'the own Home page on the server')
if (ownPage.typeId !== `page:${space.id}`) throw new Error(`the own Home page is a ${ownPage.typeId}`)
await page.getByRole('button', { name: 'Add widget' }).waitFor()
const ownBefore = JSON.stringify({ title: ownPage.title, content: ownPage.content, updatedAt: ownPage.updatedAt })
await allOpen(`/o/${own}`, 'the own Home page')

step('"Use as Home" on the dashboard: every way to Home opens it')
await page.goto(`${base}/o/${dashboard.id}`)
const house = page.locator('button[aria-pressed][title="Use as Home"]')
await house.click()
await until(async () => (await chosenHome()) === dashboard.id, 'the choice saved on the account')
await page.locator('button[aria-pressed=true][title^="This is Home"]').waitFor()
await allOpen(`/o/${dashboard.id}`, 'the dashboard')

step('phone: the bar’s Home opens the dashboard and is marked')
const phoneContext = launched ? await launched.newContext(phone) : await open(phone)
const phonePage = phoneContext.pages()[0] ?? (await phoneContext.newPage())
watch(phonePage)
current = phonePage
await login(phonePage)
await enter(phonePage)
const homeTab = phonePage.locator('nav[aria-label=Places] a[data-tab=Home]')
await homeTab.click()
await until(() => pathOf(phonePage) === `/o/${dashboard.id}`, 'the phone bar’s Home opens the dashboard')
await until(async () => (await homeTab.getAttribute('aria-current')) === 'page', 'the phone bar’s Home marked')
await phoneContext.close()
current = page

step('the house button again: back to the own Home page, unchanged')
await page.goto(`${base}/o/${dashboard.id}`)
await page.locator('button[aria-pressed=true][title^="This is Home"]').click()
await until(async () => (await chosenHome()) === null, 'the choice cleared')
await allOpen(`/o/${own}`, 'the own Home page')
await page.getByRole('button', { name: 'Add widget' }).waitFor()

step('Settings › Home › "Use my own Home page" does the same')
await put('/api/auth/me', { home: { spaceId: space.id, objectId: dashboard.id } })
await page.goto(`${base}/settings#home`)
const turnOff = page.getByRole('button', { name: 'Use my own Home page' })
await until(async () => (await turnOff.count()) > 0 || (await page.reload().then(() => sleep(600)), false), 'Settings › Home shows the chosen dashboard')
await turnOff.click()
await until(async () => (await chosenHome()) === null, 'the choice cleared from Settings')
await page.getByRole('button', { name: 'New Home dashboard' }).waitFor()
await lands(ways['sidebar Home row'], `/o/${own}`, 'the sidebar Home row after Settings')
await lands(ways['start page /'], `/o/${own}`, 'the start page after Settings')

step('the chosen dashboard in the trash: Home opens the own Home page, no error')
await put('/api/auth/me', { home: { spaceId: space.id, objectId: dashboard.id } })
await page.goto(`${base}/calendar`)
await lands(ways['start page /'], `/o/${dashboard.id}`, 'the dashboard before it is trashed')
await page.request.delete(`${base}/api/objects/${dashboard.id}`, { headers })
await page.reload()
await page.waitForSelector('nav')
for (const [name, how] of Object.entries(ways)) {
  await lands(how, `/o/${own}`, `${name} with the dashboard in the trash`)
  console.log(`  ${name} → the own Home page`)
}
await until(raised, 'the sidebar Home row raised on the own Home page')
await noErrorShown()

const ownAfter = await get(`/api/objects/${own}`)
if (JSON.stringify({ title: ownAfter.title, content: ownAfter.content, updatedAt: ownAfter.updatedAt }) !== ownBefore) throw new Error('the own Home page changed')
console.log('  the own Home page is unchanged')

await put('/api/auth/me', { home: { spaceId: space.id, objectId: null } })
for (let i = 0; i < shareMisses; i++) {
  const at = problems.findIndex((p) => /^error: Failed to load resource: .*404/.test(p))
  if (at >= 0) problems.splice(at, 1)
}
if (problems.length) console.log(problems.join('\n'))
console.log(problems.length ? `done with ${problems.length} console problems` : 'ok')
await (launched ?? context).close()
