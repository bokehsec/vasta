// Sign in with an identity provider (OpenID Connect) in the test env, against a stand-in provider
// this script runs itself on 127.0.0.1:5185 (it approves everyone, as the subject in `who`).
// Start the test env with the provider's settings, and link tester to the subject "tester-subject":
//   VASTA_OIDC_ISSUER=http://127.0.0.1:5185 VASTA_OIDC_CLIENT_ID=vasta-check VASTA_OIDC_CLIENT_SECRET=check-secret \
//   VASTA_OIDC_PUBLIC_URL=http://127.0.0.1:5183 VASTA_OIDC_NAME='Pocket ID' scripts/test-env.sh <dir>
//   VASTA_DATA=<dir> node packages/server/src/cli.ts user identity tester tester-subject --issuer http://127.0.0.1:5185
//   node oidc.mjs [base]
import { createHash, createSign, generateKeyPairSync } from 'node:crypto'
import { createServer } from 'node:http'
import { chromium } from 'playwright'

const base = process.argv[2] ?? 'http://127.0.0.1:5183'
if (!/^http:\/\/127\.0\.0\.1:518[34]$/.test(base)) throw new Error('test env only (5183/5184)')
const ISSUER = 'http://127.0.0.1:5185'
setTimeout(() => (console.log('timed out'), process.exit(1)), 90000).unref()
const step = (name) => console.log(`• ${name}`)

// The stand-in provider -----------------------------------------------------------
const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
const b64 = (value) => Buffer.from(typeof value === 'string' ? value : JSON.stringify(value)).toString('base64url')
let who = 'tester-subject'
const codes = new Map()
const provider = createServer(async (request, response) => {
  const url = new URL(request.url, ISSUER)
  const json = (body, status = 200) => response.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body))
  if (url.pathname === '/.well-known/openid-configuration') return json({ issuer: ISSUER, authorization_endpoint: `${ISSUER}/authorize`, token_endpoint: `${ISSUER}/token`, jwks_uri: `${ISSUER}/jwks` })
  if (url.pathname === '/jwks') return json({ keys: [{ ...publicKey.export({ format: 'jwk' }), kid: 'check', use: 'sig', alg: 'RS256' }] })
  if (url.pathname === '/authorize') {
    const q = url.searchParams
    const code = `code-${codes.size + 1}`
    codes.set(code, { nonce: q.get('nonce'), challenge: q.get('code_challenge'), sub: who })
    const back = new URL(q.get('redirect_uri'))
    back.searchParams.set('code', code)
    back.searchParams.set('state', q.get('state'))
    back.searchParams.set('iss', ISSUER)
    return response.writeHead(302, { location: back.toString() }).end()
  }
  if (url.pathname === '/token') {
    let body = ''
    for await (const chunk of request) body += chunk
    const form = new URLSearchParams(body)
    const entry = codes.get(form.get('code'))
    codes.delete(form.get('code'))
    const verified = entry && createHash('sha256').update(form.get('code_verifier') ?? '').digest('base64url') === entry.challenge
    if (!verified) return json({ error: 'invalid_grant' }, 400)
    const at = Math.floor(Date.now() / 1000)
    const head = `${b64({ alg: 'RS256', kid: 'check' })}.${b64({ iss: ISSUER, aud: 'vasta-check', sub: entry.sub, nonce: entry.nonce, iat: at, exp: at + 300, preferred_username: 'tester' })}`
    return json({ id_token: `${head}.${createSign('sha256').update(head).sign(privateKey).toString('base64url')}`, access_token: 'unused', token_type: 'Bearer' })
  }
  json({ error: 'not found' }, 404)
})
await new Promise((resolve) => provider.listen(5185, '127.0.0.1', resolve))

// The checks ------------------------------------------------------------------------
const browser = await chromium.launch()
const fail = (message) => {
  throw new Error(message)
}

step('the login screen offers the provider below the password form')
const page = await (await browser.newContext()).newPage()
await page.goto(`${base}/settings`)
const button = page.getByRole('link', { name: 'Sign in with Pocket ID' })
await button.waitFor()
await page.locator('#login-password').waitFor()
const box = await button.boundingBox()
const logIn = await page.locator('button[type=submit]').boundingBox()
if (!(box.y > logIn.y + logIn.height)) fail('the button is not below the password form')
if ((await button.evaluate((el) => el.scrollWidth > el.clientWidth))) fail('the button label is cut off')

step('a linked person signs in and lands on the page they asked for')
await button.click()
await page.waitForSelector('nav', { state: 'attached', timeout: 30000 })
if (new URL(page.url()).pathname !== '/settings') fail(`landed on ${page.url()}`)
const me = await page.evaluate(() => fetch('/api/auth/me').then((r) => r.json()))
if (me.username !== 'tester') fail(`signed in as ${me.username}`)

step('logging out ends it; the password still works')
await page.evaluate(() => fetch('/api/auth/logout', { method: 'POST', headers: { 'x-requested-with': 'vasta' } }))
await page.goto(base)
await page.fill('#login-username', 'tester')
await page.fill('#login-password', 'test-password')
await page.click('button[type=submit]')
await page.waitForSelector('nav', { state: 'attached', timeout: 30000 })

step('someone the provider knows but nobody linked is turned back, with a message and no session')
who = 'a-stranger'
const stranger = await (await browser.newContext()).newPage()
await stranger.goto(base)
await stranger.getByRole('link', { name: 'Sign in with Pocket ID' }).click()
await stranger.getByText('This Pocket ID account is not connected to a Vasta account.').waitFor()
if (stranger.url().includes('signin=')) fail('the message stays in the address')
if ((await stranger.evaluate(() => fetch('/api/auth/me').then((r) => r.status))) !== 401) fail('the stranger got a session')
await stranger.locator('#login-password').waitFor()

step('phone width: the label is whole')
await stranger.setViewportSize({ width: 320, height: 640 })
const narrow = stranger.getByRole('link', { name: 'Sign in with Pocket ID' })
if (await narrow.evaluate((el) => el.scrollWidth > el.clientWidth)) fail('the button label is cut off on a phone')
await stranger.screenshot({ path: 'oidc-login.png' })

console.log('ok')
await browser.close()
provider.close()
