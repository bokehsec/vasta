// Apple Mail message: links (test env only): pasted into a captured item in today's note, the link
// stays a link in the editor, is saved, and shows as a link in the Inbox's preview; a pasted
// javascript: link still becomes plain text; the address pasted as plain text becomes one link to
// it (no mailto: link inside it); clicking a link whose address is not a valid URL throws nothing.
//   node mail-links.mjs [base]      MODE=json: with the replica turned off (HTTP mode)
import { chromium } from 'playwright'

const base = process.argv[2] ?? 'http://127.0.0.1:5183'
if (!/^http:\/\/127\.0\.0\.1:518[34]$/.test(base)) throw new Error(`not the test env: ${base}`)
const browser = await chromium.launch()
const context = await browser.newContext({ locale: 'en-US', viewport: { width: 1400, height: 900 } })
if (process.env.MODE === 'json') await context.addInitScript(() => localStorage.setItem('vasta.replica', 'off'))
const page = await context.newPage()
const problems = []
page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`))
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const step = (name) => console.log(`• ${name}`)
async function until(check, what, timeout = 15000) {
  const start = Date.now()
  for (;;) {
    const value = await check()
    if (value) return value
    if (Date.now() - start > timeout) {
      console.log(problems.join('\n'))
      throw new Error(`timed out: ${what}`)
    }
    await sleep(250)
  }
}
const headers = { 'x-requested-with': 'vasta' }
const get = async (url) => (await page.request.get(`${base}${url}`)).json()

await page.goto(base)
await page.fill('#login-username', 'tester')
await page.fill('#login-password', 'test-password')
await page.click('button[type=submit]')
await page.waitForSelector('nav', { timeout: 30000 })

const href = 'message://%3Cabc123@mail.example.com%3E'
const tag = `Mail note ${Date.now() % 100000}`
const space = (await get('/api/spaces'))[0]
const captured = await (await page.request.post(`${base}/api/spaces/${space.id}/captures`, { headers, data: { text: tag } })).json()

step('a message: link pasted into a captured item stays a link')
await page.goto(`${base}/o/${captured.dailyNoteId}`)
const line = page.locator('.vasta-doc p', { hasText: tag })
await line.waitFor({ timeout: 15000 })
await line.click()
await sleep(300)
await page.keyboard.press('End')
await page.keyboard.type(' ')
const paste = (html, text) =>
  page.evaluate(([html, text]) => {
    const data = new DataTransfer()
    if (html) data.setData('text/html', html)
    data.setData('text/plain', text)
    document.activeElement.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }))
  }, [html, text])
await paste(`<a href="${href}">the email</a>`, 'the email')
await page.keyboard.type(' and ')
await paste('<a href="javascript:alert(1)">not a link</a>', 'not a link')
await sleep(300)
const links = await page.locator('.vasta-doc a').evaluateAll((as) => as.map((a) => [a.textContent, a.getAttribute('href')]))
console.log('  links in the editor:', JSON.stringify(links))
if (!links.some(([text, h]) => text === 'the email' && h === href)) throw new Error('the message: link was not kept in the editor')
if (links.some(([text, h]) => text === 'not a link' || /javascript/i.test(h ?? ''))) throw new Error('the javascript: link was kept')

step('the address pasted as plain text becomes one link to it')
await page.keyboard.type(' then ')
await paste('', href)
await sleep(300)
await page.keyboard.type(' ')
await sleep(300)
const plain = await page.locator('.vasta-doc a').evaluateAll((as) => as.map((a) => [a.textContent, a.getAttribute('href')]))
console.log('  links in the editor:', JSON.stringify(plain))
if (!plain.some(([text, h]) => text === href && h === href)) throw new Error('the pasted address is not a link to it')
if (plain.some(([, h]) => /^mailto:/i.test(h ?? ''))) throw new Error('a mailto: link inside the pasted address')

step('clicking a link whose address is not a valid URL throws nothing')
context.on('page', (opened) => void opened.close())
await page.keyboard.type('and ')
await paste('<a href="message://%3Cabc@[10.0.0.1]%3E">odd host</a>', 'odd host')
await sleep(300)
await page.locator('.vasta-doc a', { hasText: 'odd host' }).last().click()
await sleep(500)
if (problems.length) throw new Error(problems.join('\n'))

step('it is saved')
await until(async () => JSON.stringify((await get(`/api/objects/${captured.dailyNoteId}`)).content).includes(href), 'the link on the server')

step('the Inbox shows it as a link')
await page.goto(`${base}/inbox`)
const item = page.locator('main a', { hasText: 'the email' })
await item.first().waitFor({ timeout: 15000 })
const shown = await item.first().getAttribute('href')
console.log('  inbox link:', shown)
if (shown !== href) throw new Error(`the Inbox links to ${shown}`)

if (problems.length) throw new Error(problems.join('\n'))
await browser.close()
console.log('ok')
