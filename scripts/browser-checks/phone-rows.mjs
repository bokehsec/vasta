// A table and a board on a phone (390×844, touch). A table view, a query shown as a table and one
// embedded in a page are drawn as rows: the icon and the whole title (two lines), the table's other
// columns under it in the table's order, empty values skipped, no sideways scrolling and no <table>;
// a tap opens the task; a checkbox column is a box with its name on every row, ticked by a tap
// without opening the task, and kept after a reload; hiding a column in the table's settings takes it off the rows; a grouped table
// keeps its group headers with rows under each; "Show as a table on this phone" brings the real table
// back for that view, and a reload keeps it. A board shows one column at a time (scroll snapping, a
// row of chips with the columns' names and counts, the chip of the column in view marked, a tap on a
// chip bringing its column in). At desktop width the table is a table and the board has no chips.
// SHOTS=<dir> also saves screenshots.
//   node phone-rows.mjs [chromium|webkit] [base]      ALL=1: go on after a failing step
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
const open = (options) => (launched ? launched.newContext(options) : webkit.launchPersistentContext(mkdtempSync(path.join(tmpdir(), 'vasta-phone-rows-')), options))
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
const LONG = 'Book flights to Lisbon for the spring conference'
/** A signed-in page; `data` is the space (and its views and tasks) made once and shared by the contexts. */
async function session(options, data) {
  const context = await open(options)
  const page = context.pages()[0] ?? (await context.newPage())
  page.on('console', (m) => (m.type() === 'error' || m.type() === 'warning') && !/401|TextSelection endpoint|due to access control checks|async component loader|linkifyjs: already initialized|Failed to load resource/.test(m.text()) && problems.push(`${m.type()}: ${m.text()}`))
  page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`))
  await page.goto(base)
  await page.fill('#login-username', 'tester')
  await page.fill('#login-password', 'test-password')
  await page.click('button[type=submit]')
  await page.waitForSelector('main', { timeout: 30000 })
  const get = async (url) => (await page.request.get(`${base}${url}`)).json()
  const post = async (url, body) => (await page.request.post(`${base}${url}`, { headers, data: body })).json()
  const put = async (url, body) => (await page.request.put(`${base}${url}`, { headers, data: body })).json()
  if (!data) {
    const space = await post('/api/spaces', { name: `Rows ${engine} ${Date.now() % 100000}` })
    const types = (await get(`/api/spaces/${space.id}`)).types
    const task = types.find((t) => t.system === 'task')
    const filter = undefined
    const tableId = `${task.id}:rows`
    const groupedId = `${task.id}:grouped`
    const boardId = `${task.id}:board`
    // Blocked, a checkbox, would be a box on every row: hidden here, shown in the Ticks view.
    const table = { columns: [{ field: 'title' }, { field: 'status' }, { field: 'due' }, { field: 'priority' }, { field: 'updatedAt' }, { field: 'blocked', hidden: true }] }
    const views = [
      { id: tableId, name: 'Rows', layout: 'table', filter, table },
      { id: groupedId, name: 'Grouped', layout: 'table', groupBy: [{ field: 'status' }], table },
      { id: `${task.id}:ticks`, name: 'Ticks', layout: 'table', filter, table: { columns: [{ field: 'title' }, { field: 'blocked' }] } },
      { id: boardId, name: 'Board', layout: 'kanban', groupBy: [{ field: 'status' }] },
    ]
    await put(`/api/types/${task.id}`, { ...task, views })
    const day = (n) => ({ kind: 'date', value: { start: new Date(Date.now() + n * 86400000).toISOString().slice(0, 10) + 'T00:00:00.000Z', resolution: 'day' } })
    const sel = (value) => ({ kind: 'select', value: [value] })
    const make = (title, props) => post('/api/objects', { typeId: task.id, title, props })
    const tasks = {
      long: await make(LONG, { status: sel('todo'), due: day(3), priority: sel('high') }),
      plumber: await make('Call the plumber about the kitchen tap', { status: sel('doing'), due: day(1), priority: sel('medium') }),
      bare: await make('Renew the library card', { status: sel('todo') }),
      done: await make('Send the signed lease back', { status: sel('done'), priority: sel('low') }),
    }
    const pageType = types.find((t) => t.system === 'page')
    const queryType = types.find((t) => t.system === 'query')
    const query = await post('/api/objects', { typeId: queryType.id, title: 'Open tasks', query: { typeIds: [task.id], layout: 'table', table, sort: [{ field: 'title', direction: 'asc' }] } })
    const doc = await post('/api/objects', {
      typeId: pageType.id,
      title: 'Spring plans',
      content: { body: { type: 'doc', content: [{ type: 'paragraph' }, { type: 'objectEmbed', attrs: { objectId: query.id, display: 'embed' } }] } },
    })
    data = { space, task, tableId, groupedId, boardId, tasks, query, doc }
    await sleep(1500)
  }
  await page.waitForLoadState('networkidle') // a page left while its modules still load reports an import error
  await page.evaluate((id) => localStorage.setItem('vasta.space', id), data.space.id)
  await page.goto(`${base}/t/${data.task.id}`)
  await page.locator('main a[href^="/o/"]').first().waitFor({ timeout: 30000 })
  return { context, page, data }
}

const where = (page) => page.evaluate(() => location.pathname + location.search)
const box = (page, selector) => page.locator(selector).first().boundingBox()
async function shot(page, name) {
  await sleep(350)
  if (shots) await page.screenshot({ path: path.join(shots, name) })
}
async function tap(page, target) {
  const b = await (typeof target === 'string' ? page.locator(target).first() : target).boundingBox()
  await page.touchscreen.tap(b.x + b.width / 2, b.y + b.height / 2)
}
/** A type page's view: its tab. */
async function openView(page, data, name) {
  await page.waitForLoadState('networkidle')
  await page.goto(`${base}/t/${data.task.id}`)
  await page.locator('main [role=button]', { hasText: new RegExp(`^\\s*${name}\\s*$`) }).first().click()
  await page.locator('main a[href^="/o/"]').first().waitFor({ timeout: 10000 })
}
const rowOf = (page, task) => page.locator(`main a[href="/o/${task.id}"]`).first()
const fieldNames = (row) => row.locator('[data-row-field]').evaluateAll((els) => els.map((e) => e.dataset.rowField))
const sideways = (page) => page.evaluate(() => Math.max(document.documentElement.scrollWidth, document.querySelector('main').scrollWidth))

const failed = []
async function scenario(name, run) {
  step(name)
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
  const { context, page, data } = await session(phone)
  current = page
  const { tasks } = data

  await scenario('a table view is rows: no <table>, no sideways scroll', async () => {
    await openView(page, data, 'Rows')
    await page.locator('[data-phone-rows]').waitFor({ timeout: 5000 })
    if (await page.locator('main table').count()) throw new Error('a <table> on a phone')
    const wide = await sideways(page)
    if (wide > 392) throw new Error(`the page scrolls sideways: ${wide}px`)
    await shot(page, 'rows-table.png')
  })

  await scenario('a long title is shown whole on two lines; the fields line follows the table’s order and skips empty values', async () => {
    const row = rowOf(page, tasks.long)
    const title = row.locator('span.line-clamp-2')
    const text = (await title.innerText()).trim()
    if (text !== LONG) throw new Error(`title: ${text}`)
    const lines = await title.evaluate((el) => Math.round(el.getBoundingClientRect().height / parseFloat(getComputedStyle(el).lineHeight)))
    if (lines !== 2) throw new Error(`the title takes ${lines} lines`)
    if (await title.evaluate((el) => el.scrollHeight > el.clientHeight + 1)) throw new Error('the title is cut off')
    if ((await fieldNames(row)).join() !== 'status,due,priority,updatedAt') throw new Error(`fields: ${await fieldNames(row)}`)
    // The task with only a status has no due date or priority to show.
    if ((await fieldNames(rowOf(page, tasks.bare))).join() !== 'status,updatedAt') throw new Error(`bare fields: ${await fieldNames(rowOf(page, tasks.bare))}`)
    if ((await fieldNames(rowOf(page, tasks.done))).join() !== 'status,priority,updatedAt') throw new Error(`done fields: ${await fieldNames(rowOf(page, tasks.done))}`)
    if (await page.locator('main thead, main th').count()) throw new Error('column headers on the rows')
  })

  await scenario('hiding a column in the table’s settings takes it off the rows', async () => {
    await page.locator('main button', { hasText: /^\s*Columns\s*$/ }).click()
    const hide = page.locator('[data-column="due"] button[title="Hide column"]')
    await hide.waitFor()
    await hide.click()
    await until(async () => !(await fieldNames(rowOf(page, tasks.long))).includes('due'), 'Due leaves the rows')
    if ((await fieldNames(rowOf(page, tasks.long))).join() !== 'status,priority,updatedAt') throw new Error(`fields: ${await fieldNames(rowOf(page, tasks.long))}`)
    await page.locator('[data-column="due"] button[title="Show column"]').click()
    await until(async () => (await fieldNames(rowOf(page, tasks.long))).includes('due'), 'Due comes back')
    await page.keyboard.press('Escape')
  })

  await scenario('a tap opens the task', async () => {
    await tap(page, rowOf(page, tasks.plumber))
    await until(async () => (await where(page)) === `/o/${tasks.plumber.id}`, 'the task opens')
    await page.goBack()
    await page.locator('[data-phone-rows]').waitFor()
  })

  await scenario('a checkbox column is a box with its name on each row; a tap ticks it without opening the task, and it is kept', async () => {
    await openView(page, data, 'Ticks')
    await page.locator('[data-phone-rows]').waitFor({ timeout: 5000 })
    const tick = () => rowOf(page, tasks.plumber).locator('[role=checkbox][data-row-field=blocked]')
    await tick().waitFor()
    if ((await tick().innerText()).trim() !== 'Blocked') throw new Error(`the box is named: ${await tick().innerText()}`)
    if ((await tick().getAttribute('aria-checked')) !== 'false') throw new Error('the box starts ticked')
    const size = await tick().boundingBox()
    if (size.height < 43.5) throw new Error(`the box is ${size.height}px high to tap`)
    const here = await where(page)
    await tap(page, tick())
    await until(async () => (await tick().getAttribute('aria-checked')) === 'true', 'the tap ticks the box')
    await sleep(600)
    if ((await where(page)) !== here) throw new Error(`the tap opened the task: ${await where(page)}`)
    await until(async () => (await (await page.request.get(`${base}/api/objects/${tasks.plumber.id}`)).json()).props.blocked?.value === true, 'the tick is saved')
    if ((await rowOf(page, tasks.bare).locator('[role=checkbox]').getAttribute('aria-checked')) !== 'false') throw new Error('another row was ticked')
    await shot(page, 'rows-checkbox.png')
    await page.reload()
    await until(async () => (await tick().getAttribute('aria-checked')) === 'true', 'the tick is there after a reload', 30000)
    await tap(page, tick())
    await until(async () => (await tick().getAttribute('aria-checked')) === 'false', 'a second tap unticks it')
  })

  await scenario('a grouped table keeps its group headers, with rows under each', async () => {
    await openView(page, data, 'Grouped')
    await page.locator('main section header').first().waitFor()
    if (await page.locator('main table').count()) throw new Error('a <table> on a phone')
    const groups = await page.locator('main section').evaluateAll((els) => els.map((s) => ({ head: s.querySelector('header')?.innerText.replace(/\s+/g, ' ').trim(), rows: s.querySelectorAll('[data-list-row]').length })))
    if (groups.length !== 3 || groups.some((g) => !g.head || !g.rows)) throw new Error(`groups: ${JSON.stringify(groups)}`)
    if (groups.reduce((n, g) => n + g.rows, 0) !== 4) throw new Error(`rows: ${JSON.stringify(groups)}`)
    await shot(page, 'rows-grouped.png')
  })

  await scenario('a query embedded in a page as a table is rows too', async () => {
    await page.goto(`${base}/o/${data.doc.id}`)
    await page.locator('[data-phone-rows]').waitFor({ timeout: 10000 })
    if (await page.locator('main table').count()) throw new Error('a <table> in the embed')
    if ((await page.locator('[data-phone-rows] [data-list-row]').count()) !== 4) throw new Error('not four rows in the embed')
    await shot(page, 'rows-embedded.png')
    await page.goto(`${base}/o/${data.query.id}`)
    await page.locator('[data-phone-rows]').waitFor({ timeout: 10000 })
  })

  await scenario('"Show as a table on this phone" draws the table, which scrolls sideways; a reload keeps it', async () => {
    await openView(page, data, 'Rows')
    await page.locator('main button', { hasText: /^\s*Columns\s*$/ }).click()
    const toggle = page.locator('[data-phone-table]')
    await toggle.waitFor()
    await toggle.click()
    await page.keyboard.press('Escape')
    await page.locator('main table').waitFor({ timeout: 5000 })
    if (await page.locator('[data-phone-rows]').count()) throw new Error('rows beside the table')
    const scrolls = await page.locator('main table').evaluate((el) => el.parentElement.scrollWidth > el.parentElement.clientWidth)
    if (!scrolls) throw new Error('the table does not scroll sideways')
    await shot(page, 'rows-as-table.png')
    await page.reload()
    await page.locator('main table').waitFor({ timeout: 10000 })
    // Another view of the type is still rows.
    await openView(page, data, 'Grouped')
    await page.locator('[data-phone-rows]').first().waitFor()
    await openView(page, data, 'Rows')
    await page.locator('main table').waitFor()
    await page.locator('main button', { hasText: /^\s*Columns\s*$/ }).click()
    await page.locator('[data-phone-table]').click()
    await page.keyboard.press('Escape')
    await page.locator('[data-phone-rows]').waitFor({ timeout: 5000 })
  })

  const chips = (page) => page.locator('[data-board-chip]')
  const inView = (page) => page.locator('[data-board-chip][aria-current]').evaluateAll((els) => els.map((e) => e.dataset.boardChip))
  await scenario('a board shows one column at a time, with a chip for each column and its count', async () => {
    await openView(page, data, 'Board')
    await chips(page).first().waitFor()
    const names = await chips(page).evaluateAll((els) => els.map((e) => e.textContent.replace(/\s+/g, ' ').trim()))
    if (!names.join('|').startsWith('To do2|In progress1|Done1')) throw new Error(`chips: ${names}`)
    const snap = await page.locator('[data-board-root]').evaluate((el) => getComputedStyle(el).scrollSnapType)
    if (!/x/.test(snap)) throw new Error(`no scroll snapping: ${snap}`)
    const [first, second] = await page.locator('[data-board-col-header]').evaluateAll((els) => els.slice(0, 2).map((e) => e.getBoundingClientRect().toJSON()))
    if (first.width < 390 * 0.8 || first.right > 390) throw new Error(`the first column: ${JSON.stringify(first)}`)
    if (second.left < 390 * 0.85) throw new Error(`the next column shows more than a sliver: ${second.left}`)
    if ((await inView(page)).length !== 1 || (await inView(page))[0] !== (await chips(page).first().getAttribute('data-board-chip'))) throw new Error(`in view: ${await inView(page)}`)
    await shot(page, 'board-column.png')
  })

  await scenario('a tap on a chip brings its column in and marks the chip', async () => {
    const second = chips(page).nth(1)
    const key = await second.getAttribute('data-board-chip')
    await tap(page, second)
    await until(async () => (await inView(page))[0] === key, 'the second chip is marked')
    const leftOf = () => page.locator(`[data-board-col-header="${key}"]`).evaluate((el) => el.getBoundingClientRect().left)
    const edge = (await box(page, '[data-board-root]')).x + 12
    await until(async () => Math.abs((await leftOf()) - edge) < 2, 'the column rests at the left edge')
    await shot(page, 'board-second.png')
    // Scrolling by hand moves the mark back.
    await page.locator('[data-board-root]').evaluate((el) => el.scrollTo({ left: 0 }))
    await until(async () => (await inView(page))[0] === (await chips(page).first().getAttribute('data-board-chip')), 'the first chip is marked again')
  })
  await context.close()

  const wide = await session(desktop, data)
  current = wide.page
  await scenario('at desktop width the table is a table and the board has no chips', async () => {
    const { page } = wide
    await openView(page, data, 'Rows')
    await page.locator('main table').waitFor({ timeout: 5000 })
    if (await page.locator('[data-phone-rows]').count()) throw new Error('rows at desktop width')
    await shot(page, 'rows-desktop.png')
    await openView(page, data, 'Board')
    await page.locator('[data-board-col-header]').first().waitFor()
    if (await page.locator('[data-board-chip]').count()) throw new Error('chips at desktop width')
    const snap = await page.locator('[data-board-root]').evaluate((el) => getComputedStyle(el).scrollSnapType)
    if (/x/.test(snap)) throw new Error(`snapping at desktop width: ${snap}`)
  })
  await wide.context.close()

  if (failed.length) throw new Error(`failed: ${failed.join(' | ')}`)
  if (problems.length) throw new Error(problems.join('\n'))
  console.log(`\nAll phone-rows checks passed for ${engine}.`)
} catch (error) {
  const shot = path.join(tmpdir(), `vasta-phone-rows-${engine}.png`)
  await current?.screenshot({ path: shot }).catch(() => {})
  console.log('screenshot:', shot)
  if (problems.length) console.log(problems.join('\n'))
  throw error
} finally {
  await launched?.close()
  if (!launched) process.exit(process.exitCode ?? 0)
}
