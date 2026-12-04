// Two pages of one account (MODE=json: without the replica, as in a second tab): a type made through
// the API and one renamed in Type settings on page A show on page B without a reload, and page A
// never shows the old name again once saved. Then three select options created quickly on page A
// while the server answers its type saves slowly: all three are stored and stay shown on both pages.
import { chromium } from 'playwright'
const base = 'http://127.0.0.1:5183'
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const browser = await chromium.launch()
const context = await browser.newContext()
if (process.env.MODE === 'json') await context.addInitScript(() => localStorage.setItem('vasta.replica', 'off'))
const a = await context.newPage()
await a.goto(base)
await a.fill('#login-username', 'tester')
await a.fill('#login-password', 'test-password')
await a.click('button[type=submit]')
await a.waitForSelector('nav')
const b = await context.newPage()
await b.goto(base)
await b.waitForSelector('nav')
await sleep(1500)
const headers = { 'x-requested-with': 'vasta' }
const space = (await (await a.request.get(`${base}/api/spaces`)).json())[0]
async function until(check, what, timeout = 8000) {
  const start = Date.now()
  while (!(await check())) {
    if (Date.now() - start > timeout) throw new Error(`timed out: ${what}`)
    await sleep(100)
  }
  return Date.now() - start
}
const link = (page, id) => page.locator(`nav a[href="/t/${id}"]`)

console.log('• a type made through the API shows on page B')
const made = await (await a.request.post(`${base}/api/types`, { headers, data: { spaceId: space.id, name: 'Gadget', pluralName: 'Gadgets' } })).json()
console.log(`  shown after ${await until(async () => (await link(b, made.id).count()) > 0, 'new type in page B\'s sidebar')} ms`)

console.log('• renamed in Type settings on page A: page B shows it, page A keeps it')
await a.goto(`${base}/t/${made.id}?settings=1`)
const dialog = a.locator('[role=dialog]')
await dialog.waitFor()
await dialog.locator('input').nth(0).fill('Widget')
await dialog.locator('input').nth(1).fill('Widgets')
await dialog.getByRole('button', { name: 'Save' }).click()
await until(async () => ((await link(a, made.id).textContent()) ?? '').includes('Widgets'), 'rename on page A')
const seenOnA = []
for (let i = 0; i < 30; i++) {
  seenOnA.push(((await link(a, made.id).textContent()) ?? '').trim())
  await sleep(100)
}
console.log(`  page B shows it after ${await until(async () => ((await link(b, made.id).textContent()) ?? '').includes('Widgets'), 'rename on page B')} ms`)
const names = [...new Set(seenOnA)]
console.log(`  page A over 3 s: ${names.join(' | ')}`)
if (names.some((n) => !n.includes('Widgets'))) throw new Error('page A showed the old name again')
const renamed = await (await a.request.get(`${base}/api/types/${made.id}`)).json()
if (renamed.name !== 'Widget') throw new Error(`stored name ${renamed.name}`)

console.log('• three select options created quickly on page A, each type save answered 1.5 s late')
const field = { id: 'colors', name: 'Colors', kind: 'select', multiple: true, options: [] }
const typed = await (await a.request.put(`${base}/api/types/${made.id}`, { headers, data: { ...renamed, properties: [...renamed.properties, field] } })).json()
const item = await (await a.request.post(`${base}/api/objects`, { headers, data: { typeId: typed.id, title: 'Lamp' } })).json()
// Both pages open the object before the options exist; page B gets them only from change events.
await a.goto(`${base}/o/${item.id}`)
await b.goto(`${base}/o/${item.id}`)
const row = (page) => page.locator('.vasta-prop-row', { hasText: 'Colors' })
await row(a).waitFor()
await row(b).waitFor()
let slow = 0
await a.route(`**/api/types/${made.id}`, async (route) => {
  if (route.request().method() !== 'PUT') return route.fallback()
  slow++
  const response = await route.fetch()
  await sleep(1500)
  await route.fulfill({ response })
  slow--
})
await row(a).getByRole('button').first().click()
const input = a.getByPlaceholder('New option…')
for (const label of ['Red', 'Green', 'Blue']) {
  await input.fill(label)
  await input.press('Enter')
  await sleep(150)
}
const labels = (type) => type.properties.find((p) => p.id === 'colors')?.options.map((o) => o.label).join(',')
const stored = async () => labels(await (await a.request.get(`${base}/api/types/${made.id}`)).json())
await until(async () => (await stored()) === 'Red,Green,Blue', 'the three options stored', 15000)
await until(async () => slow === 0, 'the saves answered')
await a.unroute(`**/api/types/${made.id}`)
await sleep(2000)
console.log(`  stored: ${await stored()}`)
// The options each page shows in the field's menu (page A's is still open).
const menu = async (page) => (await page.getByPlaceholder('New option…').locator('..').innerText()).split('\n').map((l) => l.trim()).filter(Boolean)
const shownOnA = await menu(a)
await row(b).getByRole('button').first().click()
const shownOnB = await menu(b)
console.log(`  page A shows: ${shownOnA.join(',')} | page B shows: ${shownOnB.join(',')}`)
for (const [page, shown] of [['A', shownOnA], ['B', shownOnB]])
  for (const label of ['Red', 'Green', 'Blue']) if (!shown.includes(label)) throw new Error(`page ${page} does not show ${label}`)
await browser.close()
console.log('OK')
