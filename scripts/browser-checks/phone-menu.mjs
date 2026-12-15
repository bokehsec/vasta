// Which places a phone's bottom bar has (390×844, touch): Settings › Appearance lists the five
// defaults (Today, Tasks, Inbox, Calendar, Search) with their icons and move up / move down / remove
// buttons; removing one takes it out of the bar at once; Home is offered only when the space has a
// Home page, then it is in the bar, opens the page and is marked there, and when the Home page is
// cleared it stays in the list with a note and the bar leaves it out; an object type (a custom "Books") can be added: it is in the bar, opens its page
// and is marked there; moving it up changes the bar's order; with five places Add is disabled, and
// the last place cannot be removed; the choice survives a reload, is the same in every space (a type
// of another space shows nowhere else), and Reset to defaults brings the five back; at desktop width
// Appearance has no such block. SHOTS=<dir> also saves screenshots.
//   node phone-menu.mjs [chromium|webkit] [base]      ALL=1: go on after a failing step
import { mkdirSync, mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { chromium, webkit } from 'playwright'

const engine = process.argv[2] ?? 'chromium'
const base = process.argv[3] ?? 'http://127.0.0.1:5183'
if (!/^http:\/\/127\.0\.0\.1:518[34]$/.test(base)) throw new Error(`not the test env: ${base}`)
const shots = process.env.SHOTS
if (shots) mkdirSync(shots, { recursive: true })

const phone = { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, hasTouch: true, ...(engine === 'webkit' ? {} : { isMobile: true }), locale: 'en-US', timezoneId: 'America/Toronto' }
const desktop = { viewport: { width: 1280, height: 800 }, locale: 'en-US', timezoneId: 'America/Toronto' }
const launched = engine === 'webkit' ? undefined : await chromium.launch()
const open = (options) => (launched ? launched.newContext(options) : webkit.launchPersistentContext(mkdtempSync(path.join(tmpdir(), 'vasta-phone-menu-')), options))
const problems = []
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const step = (name) => console.log(`• ${name}`)
async function until(check, what, timeout = 10000) {
  const start = Date.now()
  for (;;) {
    const value = await check()
    if (value) return value
    if (Date.now() - start > timeout) throw new Error(`timed out: ${what}`)
    await sleep(200)
  }
}

const headers = { 'x-requested-with': 'vasta' }
/** Opens a type's page, which switches to the type's space (a stored space the replica has not heard of yet would not). */
async function inSpace(page, typeId) {
  await page.goto(`${base}/t/${typeId}`)
  await page.locator(bar).or(page.locator('aside')).first().waitFor({ timeout: 30000 })
  await page.locator('main a[href^="/o/"]').first().waitFor({ timeout: 30000 })
}

/** A signed-in page in a space of its own, with a custom type Books (an API call each: the check leaves no trace in the seed space). */
async function session(options) {
  const context = await open(options)
  const page = context.pages()[0] ?? (await context.newPage())
  page.on('console', (m) => (m.type() === 'error' || m.type() === 'warning') && !/401|TextSelection endpoint|due to access control checks|async component loader|linkifyjs: already initialized|Failed to load resource/.test(m.text()) && problems.push(`${m.type()}: ${m.text()}`))
  page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`))
  await page.goto(base)
  await page.fill('#login-username', 'tester')
  await page.fill('#login-password', 'test-password')
  await page.click('button[type=submit]')
  await page.waitForSelector('main', { timeout: 30000 })
  const post = async (url, data) => (await page.request.post(`${base}${url}`, { headers, data })).json()
  const stamp = Date.now() % 100000
  const space = await post('/api/spaces', { name: `Menu ${engine} ${stamp}` })
  const books = await post('/api/types', { spaceId: space.id, name: 'Book', pluralName: 'Books', icon: { kind: 'icon', value: 'ph:book-open' } })
  await post('/api/objects', { typeId: books.id, title: 'A book' })
  const other = await post('/api/spaces', { name: `Menu other ${engine} ${stamp}` })
  const otherTask = (await (await page.request.get(`${base}/api/spaces/${other.id}`)).json()).types.find((t) => t.system === 'task')
  await inSpace(page, books.id)
  return { context, page, space, other, otherTask, books }
}

const bar = '[data-phone-bar]'
const block = '[data-phone-bar-settings]'
const place = (name) => `${bar} [data-place="${name}"]`
const where = (page) => page.evaluate(() => location.pathname + location.search)
const box = (page, selector) => page.locator(selector).first().boundingBox()
async function shot(page, name) {
  await sleep(350)
  if (shots) await page.screenshot({ path: path.join(shots, name) })
}
async function tap(page, selector) {
  const b = await box(page, selector)
  await page.touchscreen.tap(b.x + b.width / 2, b.y + b.height / 2)
}
const barNames = (page) => page.locator(`${bar} [data-place]`).evaluateAll((els) => els.map((e) => e.textContent.trim()))
const listNames = (page) => page.locator(`${block} li [data-name]`).evaluateAll((els) => els.map((e) => e.textContent.trim()))
const listIds = (page) => page.locator(`${block} li`).evaluateAll((els) => els.map((e) => e.dataset.phoneBarItem))
async function barIs(page, expected, what) {
  await until(async () => (await barNames(page)).join() === expected, `${what}: the bar is ${expected} (now ${await barNames(page)})`)
}
/** Settings › Appearance with the block in view. Loaded through another page: a reload of Settings can stall in headless WebKit. */
async function settings(page) {
  await page.goto(`${base}/inbox`)
  await page.locator(bar).waitFor({ timeout: 10000 })
  await page.goto(`${base}/settings#appearance`)
  await page.locator(block).waitFor({ timeout: 10000 })
  await showBlock(page)
}
/** Scrolls the block to just under the top bar. */
async function showBlock(page) {
  await page.locator(block).evaluate((el) => {
    const main = document.querySelector('main')
    main.scrollTop += el.getBoundingClientRect().top - main.getBoundingClientRect().top - 16
  })
  await sleep(300)
}

// Headless WebKit freezes on Settings in this environment, also without this change (the page stops
// answering about six seconds after it opens), so there the choice is stored as the page would store
// it and the bar's side is checked; WEBKIT_SETTINGS=1 drives Settings in WebKit anyway (it may hang).
const viaSettings = engine !== 'webkit' || !!process.env.WEBKIT_SETTINGS
const failed = []
async function scenario(name, run, needsSettings = false) {
  step(name + (needsSettings && !viaSettings ? ' (skipped: Settings)' : ''))
  if (needsSettings && !viaSettings) return
  try {
    await run()
  } catch (error) {
    if (!process.env.ALL) throw error
    failed.push(name)
    console.log(`  FAIL: ${error.message}`)
  }
}

let current
try {
  const { context, page, space, other, otherTask, books } = await session(phone)
  current = page
  const rowButton = (id, what) => page.locator(`${block} li[data-phone-bar-item="${id}"] ${what}`)
  const enabled = (id, what) => rowButton(id, what).isEnabled()

  await scenario('Settings › Appearance has the block with the five defaults, each with an icon and buttons', async () => {
    await settings(page)
    if ((await listNames(page)).join() !== 'Today,Tasks,Inbox,Calendar,Search') throw new Error(`list: ${await listNames(page)}`)
    if ((await page.locator(`${block} li svg`).count()) < 5) throw new Error('the rows have no icons')
    if ((await enabled('today', '[data-move=up]')) || !(await enabled('today', '[data-move=down]'))) throw new Error('Today: move up should be disabled, move down enabled')
    if ((await enabled('search', '[data-move=down]')) || !(await enabled('search', '[data-move=up]'))) throw new Error('Search: move down should be disabled, move up enabled')
    if (!(await enabled('inbox', '[data-remove]'))) throw new Error('Remove is disabled with five places')
    await barIs(page, 'Today,Tasks,Inbox,Calendar,Search', 'the defaults')
    if ((await page.locator(`${block} li [data-note]`).count()) !== 0) throw new Error('a row has a note, with no Home page chosen')
    await shot(page, 'menu-settings.png')
  }, true)

  await scenario('removing a place takes it out of the bar at once', async () => {
    await rowButton('today', '[data-remove]').click()
    await barIs(page, 'Tasks,Inbox,Calendar,Search', 'Today removed')
    if ((await listNames(page)).join() !== 'Tasks,Inbox,Calendar,Search') throw new Error(`list: ${await listNames(page)}`)
  }, true)

  await scenario('an object type can be added and is in the bar', async () => {
    const options = await page.locator(`${block} select option`).evaluateAll((els) => els.map((e) => e.textContent.trim()))
    for (const name of ['Today', 'Books']) if (!options.includes(name)) throw new Error(`Add offers ${options}, not ${name}`)
    if (options.includes('Home')) throw new Error(`Add offers Home, but the space has no Home page: ${options}`)
    for (const name of ['Tasks', 'Inbox', 'Calendar', 'Search']) if (options.includes(name)) throw new Error(`Add offers ${name}, which is in the bar`)
    await page.locator(`${block} select`).selectOption({ label: 'Books' })
    await barIs(page, 'Tasks,Inbox,Calendar,Search,Books', 'Books added')
    if (!(await listIds(page)).includes(`type:${books.id}`)) throw new Error(`list: ${await listIds(page)}, books ${books.id}`)
  }, true)

  await scenario('moving a place changes the bar\'s order', async () => {
    for (let i = 0; i < 4; i++) await rowButton(`type:${books.id}`, '[data-move=up]').click()
    await barIs(page, 'Books,Tasks,Inbox,Calendar,Search', 'Books moved to the top')
    if ((await enabled(`type:${books.id}`, '[data-move=up]')) || (await listNames(page))[0] !== 'Books') throw new Error(`list: ${await listNames(page)}`)
    await rowButton('tasks', '[data-move=down]').click()
    await barIs(page, 'Books,Inbox,Tasks,Calendar,Search', 'Tasks moved down')
    await rowButton('tasks', '[data-move=up]').click()
    await barIs(page, 'Books,Tasks,Inbox,Calendar,Search', 'Tasks moved back')
  }, true)

  await scenario('with five places Add is disabled, with a hint', async () => {
    const select = page.locator(`${block} select`)
    if (await select.isEnabled()) throw new Error('Add is enabled with five places')
    const hint = await select.locator('option').first().textContent()
    if (!/Remove a place/.test(hint)) throw new Error(`hint: ${hint}`)
    await showBlock(page)
    await shot(page, 'menu-custom.png')
  }, true)

  if (!viaSettings) {
    await page.evaluate((ids) => localStorage.setItem('vasta.phone-bar', JSON.stringify(ids)), [`type:${books.id}`, 'tasks', 'inbox', 'calendar', 'search'])
    await inSpace(page, books.id)
  }
  await scenario('the type\'s place opens its page and is marked there; another space\'s bar leaves it out', async () => {
    await tap(page, place(`type:${books.id}`))
    await until(async () => (await where(page)) === `/t/${books.id}`, 'Books opens its page')
    const marked = await page.evaluate(() => [...document.querySelectorAll('[data-phone-bar] [aria-current=page]')].map((a) => a.textContent.trim()))
    if (marked.join() !== 'Books') throw new Error(`marked: ${marked}`)
    await barIs(page, 'Books,Tasks,Inbox,Calendar,Search', 'on its page')
    await shot(page, 'menu-bar.png')
    // Another space has the choice too (it is one list for all spaces), without a type it does not have.
    await page.goto(`${base}/t/${otherTask.id}`)
    await page.locator(bar).waitFor({ timeout: 10000 })
    await barIs(page, 'Tasks,Inbox,Calendar,Search', `in ${other.name}`)
  })

  await scenario('the choice is kept after a reload', async () => {
    await inSpace(page, books.id)
    await barIs(page, 'Books,Tasks,Inbox,Calendar,Search', 'after the reload')
  })

  await scenario('the last remaining place cannot be removed', async () => {
    await settings(page)
    if ((await listNames(page)).join() !== 'Books,Tasks,Inbox,Calendar,Search') throw new Error(`list after the reload: ${await listNames(page)}`)
    for (let i = 0; i < 4; i++) await page.locator(`${block} li [data-remove]`).last().click()
    await barIs(page, 'Books', 'down to one place')
    if (await page.locator(`${block} li [data-remove]`).isEnabled()) throw new Error('the last place can be removed')
    if (await page.locator(`${block} select`).isDisabled()) throw new Error('Add is disabled with one place')
  }, true)

  await scenario('Reset to defaults brings the five back', async () => {
    await page.locator('[data-phone-bar-reset]').click()
    await barIs(page, 'Today,Tasks,Inbox,Calendar,Search', 'reset')
    if ((await listNames(page)).join() !== 'Today,Tasks,Inbox,Calendar,Search') throw new Error(`list: ${await listNames(page)}`)
    await page.goto(`${base}/inbox`)
    await barIs(page, 'Today,Tasks,Inbox,Calendar,Search', 'reset kept after a reload')
  }, true)

  // A Home page chosen through the API (as Settings › Home does), then cleared again. Home is a
  // place like the others: in the bar where the space has the page, left out where it has none.
  const setHome = (objectId) => page.request.put(`${base}/api/auth/me`, { headers, data: { home: { spaceId: space.id, objectId } } })
  const home = await (await page.request.post(`${base}/api/objects`, { headers, data: { typeId: `page:${space.id}`, title: 'Menu home' } })).json()
  const withHome = ['today', 'tasks', 'inbox', 'calendar', 'home']
  const chooseHome = () => page.evaluate((ids) => localStorage.setItem('vasta.phone-bar', JSON.stringify(ids)), withHome)
  try {
    await scenario('with a Home page, Add offers Home; it is in the bar, opens the Home page and is marked there', async () => {
      await setHome(home.id)
      if (viaSettings) {
        await settings(page)
        const options = await page.locator(`${block} select option`).evaluateAll((els) => els.map((e) => e.textContent.trim()))
        if (!options.includes('Home')) throw new Error(`Add offers ${options}, not Home`)
        await rowButton('search', '[data-remove]').click()
        await page.locator(`${block} select`).selectOption({ label: 'Home' })
      } else {
        await chooseHome()
        await inSpace(page, books.id)
      }
      await barIs(page, 'Today,Tasks,Inbox,Calendar,Home', 'Home added')
      await tap(page, place('home'))
      await until(async () => (await where(page)) === `/o/${home.id}`, 'Home opens the Home page')
      const marked = await page.evaluate(() => [...document.querySelectorAll('[data-phone-bar] [aria-current=page]')].map((a) => a.dataset.place))
      if (marked.join() !== 'home') throw new Error(`marked: ${marked}`)
    })

    await scenario('without a Home page the bar leaves Home out and Settings keeps its row, with a note', async () => {
      await setHome(null)
      if (viaSettings) await settings(page)
      else await inSpace(page, books.id)
      await barIs(page, 'Today,Tasks,Inbox,Calendar', 'Home left out')
      if (!viaSettings) return
      if ((await listIds(page)).join() !== withHome.join()) throw new Error(`list: ${await listIds(page)}`)
      const note = await page.locator(`${block} li[data-phone-bar-item=home] [data-note]`).innerText()
      if (note !== 'Not in the bar here: this space has no Home page.') throw new Error(`note: ${note}`)
      if ((await page.locator(`${block} li [data-note]`).count()) !== 1) throw new Error('another row has a note')
      await rowButton('home', '[data-remove]').click()
      await barIs(page, 'Today,Tasks,Inbox,Calendar', 'Home removed')
      if ((await listIds(page)).includes('home')) throw new Error(`list: ${await listIds(page)}`)
    })
  } finally {
    await setHome(null)
  }
  await context.close()

  // Settings again: only Chromium checks this (see viaSettings).
  const wide = engine === 'webkit' ? undefined : await session(desktop)
  current = wide?.page ?? current
  if (wide) await scenario('at desktop width Appearance has no such block', async () => {
    const { page } = wide
    await page.goto(`${base}/settings#appearance`)
    await page.locator('#appearance').waitFor({ timeout: 10000 })
    await sleep(500)
    if (await page.locator(block).count()) throw new Error('the phone bar block at desktop width')
    if (await page.locator(bar).count()) throw new Error('the phone bar at desktop width')
  })
  await wide?.context.close()

  if (failed.length) throw new Error(`failed: ${failed.join(' | ')}`)
  if (problems.length) throw new Error(problems.join('\n'))
  console.log(`\nAll phone-menu checks passed for ${engine}.`)
} catch (error) {
  const shot = path.join(tmpdir(), `vasta-phone-menu-${engine}.png`)
  await current?.screenshot({ path: shot }).catch(() => {})
  console.log(error.message)
  console.log('screenshot:', shot)
  if (problems.length) console.log(problems.join('\n'))
  throw error
} finally {
  await launched?.close()
  if (!launched) process.exit(process.exitCode ?? 0)
}
