import { execFileSync } from 'node:child_process'
import { createHash, createHmac, generateKeyPairSync, sign, constants, type KeyObject } from 'node:crypto'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { NodeMediaStore } from '@vasta/core/media-node'
import { NodeStore } from '@vasta/core/node'
import { AccountError, AccountService } from '../src/accounts.ts'
import { createApp } from '../src/app.ts'
import { CaptureService } from '../src/capture.ts'
import { ChangeFeed } from '../src/events.ts'
import { OidcService, cleanNext, oidcFromEnv } from '../src/oidc.ts'

const ISSUER = 'https://id.example.test'
const PUBLIC_URL = 'https://vasta.example.test'
const CLIENT_ID = 'vasta-client'
const CLIENT_SECRET = 'a-long-client-secret'
const PASSWORD = 'correct horse'
const APP = { 'x-requested-with': 'vasta', 'content-type': 'application/json' }

const b64 = (value: string | Buffer) => Buffer.from(value).toString('base64url')

type Signing = 'rs256' | 'ps256' | 'es256' | 'badsignature' | 'none' | 'hs256' | 'unknown-kid'

interface Grant {
  sub: string
  /** Replaces the claims the provider would send, e.g. a wrong `iss`. */
  claims?: Record<string, unknown>
  signing?: Signing
  /** The provider's idea of the code challenge, to simulate a wrong verifier. */
  challenge?: string
}

/** An identity provider behind an injected fetch: discovery, keys, and a token endpoint that checks what it is sent. */
function provider() {
  const rsa = generateKeyPairSync('rsa', { modulusLength: 2048 })
  const stranger = generateKeyPairSync('rsa', { modulusLength: 2048 })
  const ec = generateKeyPairSync('ec', { namedCurve: 'P-256' })
  const jwk = (key: KeyObject, kid: string, alg: string) => ({ ...key.export({ format: 'jwk' }), kid, use: 'sig', alg })
  const keys = { keys: [jwk(rsa.publicKey, 'rsa-1', 'RS256'), jwk(ec.publicKey, 'ec-1', 'ES256')] }
  const codes = new Map<string, { grant: Grant; nonce: string; challenge: string; redirectUri: string }>()
  const calls: string[] = []
  let counter = 0

  const jwt = (header: Record<string, unknown>, claims: Record<string, unknown>, signature: (data: Buffer) => Buffer) => {
    const data = `${b64(JSON.stringify(header))}.${b64(JSON.stringify(claims))}`
    return `${data}.${b64(signature(Buffer.from(data)))}`
  }
  const issue = (signing: Signing, claims: Record<string, unknown>) => {
    switch (signing) {
      case 'rs256':
        return jwt({ alg: 'RS256', kid: 'rsa-1' }, claims, (d) => sign('sha256', d, rsa.privateKey))
      case 'ps256':
        return jwt({ alg: 'PS256', kid: 'rsa-1' }, claims, (d) => sign('sha256', d, { key: rsa.privateKey, padding: constants.RSA_PKCS1_PSS_PADDING, saltLength: 32 }))
      case 'es256':
        return jwt({ alg: 'ES256', kid: 'ec-1' }, claims, (d) => sign('sha256', d, { key: ec.privateKey, dsaEncoding: 'ieee-p1363' }))
      case 'badsignature':
        return jwt({ alg: 'RS256', kid: 'rsa-1' }, claims, (d) => sign('sha256', d, stranger.privateKey))
      case 'none':
        // A signature part that is not empty, so the token gets as far as the algorithm check.
        return jwt({ alg: 'none', kid: 'rsa-1' }, claims, (d) => sign('sha256', d, rsa.privateKey))
      case 'hs256':
        return jwt({ alg: 'HS256', kid: 'rsa-1' }, claims, (d) => createHmac('sha256', CLIENT_SECRET).update(d).digest())
      case 'unknown-kid':
        return jwt({ alg: 'RS256', kid: 'nobody' }, claims, (d) => sign('sha256', d, rsa.privateKey))
    }
  }
  const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

  const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input))
    calls.push(`${init?.method ?? 'GET'} ${url.pathname}`)
    if (url.pathname === '/.well-known/openid-configuration') {
      return json({ issuer: ISSUER, authorization_endpoint: `${ISSUER}/authorize`, token_endpoint: `${ISSUER}/api/oidc/token`, jwks_uri: `${ISSUER}/.well-known/jwks.json` })
    }
    if (url.pathname === '/.well-known/jwks.json') return json(keys)
    if (url.pathname === '/api/oidc/token') {
      const headers = new Headers(init?.headers)
      if (headers.get('authorization') !== `Basic ${Buffer.from(`${CLIENT_ID}:${CLIENT_SECRET}`).toString('base64')}`) return json({ error: 'invalid_client' }, 401)
      const form = new URLSearchParams(String(init?.body))
      const entry = codes.get(form.get('code') ?? '')
      codes.delete(form.get('code') ?? '')
      if (form.get('grant_type') !== 'authorization_code' || !entry || form.get('redirect_uri') !== entry.redirectUri) return json({ error: 'invalid_grant' }, 400)
      if (createHash('sha256').update(form.get('code_verifier') ?? '').digest('base64url') !== entry.challenge) return json({ error: 'invalid_grant', error_description: 'PKCE' }, 400)
      const at = Math.floor(Date.now() / 1000)
      const claims = { iss: ISSUER, sub: entry.grant.sub, aud: CLIENT_ID, exp: at + 300, iat: at, nonce: entry.nonce, ...entry.grant.claims }
      return json({ access_token: 'unused', token_type: 'Bearer', id_token: issue(entry.grant.signing ?? 'rs256', claims) })
    }
    return json({ error: 'not found' }, 404)
  }) as typeof fetch

  return {
    fetch: fetchImpl,
    calls,
    /** The person approves at the provider: the code it hands back for an authorization request. */
    approve(authorizationUrl: string, grant: Grant) {
      const url = new URL(authorizationUrl)
      const code = `code-${++counter}`
      codes.set(code, { grant, nonce: url.searchParams.get('nonce')!, challenge: grant.challenge ?? url.searchParams.get('code_challenge')!, redirectUri: url.searchParams.get('redirect_uri')! })
      return { code, state: url.searchParams.get('state')! }
    },
  }
}

function setup(options: { oidc?: boolean; idp?: ReturnType<typeof provider>; issuer?: string } = {}) {
  const store = new NodeStore(':memory:')
  const media = new NodeMediaStore(mkdtempSync(path.join(tmpdir(), 'vasta-oidc-')))
  const feed = new ChangeFeed()
  const capture = new CaptureService({ store, media, feed, timeZone: 'UTC' })
  const accounts = new AccountService({ store, capture })
  const idp = options.idp ?? provider()
  const oidc = new OidcService({ issuer: options.issuer ?? ISSUER, clientId: CLIENT_ID, clientSecret: CLIENT_SECRET, publicUrl: PUBLIC_URL, name: 'Pocket ID', fetch: idp.fetch })
  const app = createApp({ store, media, feed, capture, accounts, ...(options.oidc === false ? {} : { oidc }) })
  return { store, accounts, app, idp, oidc }
}

/** A browser at the public address: keeps cookies between requests, never follows redirects. */
function browser(app: ReturnType<typeof setup>['app'], host = 'vasta.example.test') {
  const jar = new Map<string, string>()
  const request = async (url: string, init: RequestInit = {}) => {
    const cookie = [...jar].map(([name, value]) => `${name}=${value}`).join('; ')
    const response = await app.request(url, {
      ...init,
      headers: { host, 'x-forwarded-proto': 'https', ...(init.headers as Record<string, string> | undefined), ...(cookie ? { cookie } : {}) },
    })
    for (const line of response.headers.getSetCookie()) {
      const [pair] = line.split(';')
      const [name, ...value] = pair!.split('=')
      if (/max-age=0|expires=thu, 01 jan 1970/i.test(line)) jar.delete(name!)
      else jar.set(name!, value.join('='))
    }
    return response
  }
  return { request, jar }
}

/** Starts a sign-in and returns what the provider would be shown. */
async function begin(b: ReturnType<typeof browser>, next = '/page') {
  const start = await b.request(`/api/auth/oidc/start?next=${encodeURIComponent(next)}`)
  expect(start.status).toBe(302)
  return start.headers.get('location')!
}

/** The whole round trip; the callback's response. */
async function signIn(world: ReturnType<typeof setup>, b: ReturnType<typeof browser>, grant: Grant, next = '/page') {
  const { code, state } = world.idp.approve(await begin(b, next), grant)
  return b.request(`/api/auth/oidc/callback?state=${state}&code=${code}`)
}

async function withUser() {
  const world = setup()
  const alice = await world.accounts.createUser({ username: 'alice', password: PASSWORD })
  world.accounts.linkIdentity(alice.id, ISSUER, 'subject-alice')
  return { ...world, alice }
}

// The server logs why it refused someone; keep that out of the test output.
beforeEach(() => {
  vi.spyOn(console, 'warn').mockImplementation(() => {})
})
afterEach(() => {
  vi.restoreAllMocks()
})

describe('signing in with an identity provider', () => {
  it('signs a linked person in and sends them where they were going', async () => {
    const { app, idp, alice } = await withUser()
    const b = browser(app)
    const location = await begin(b, '/page?x=1')
    const authorize = new URL(location)
    expect(`${authorize.origin}${authorize.pathname}`).toBe(`${ISSUER}/authorize`)
    expect(Object.fromEntries(authorize.searchParams)).toMatchObject({
      response_type: 'code',
      response_mode: 'query',
      scope: 'openid profile',
      client_id: CLIENT_ID,
      redirect_uri: `${PUBLIC_URL}/api/auth/oidc/callback`,
      code_challenge_method: 'S256',
    })
    expect(b.jar.has('__Host-vasta_oidc')).toBe(true)

    const { code, state } = idp.approve(location, { sub: 'subject-alice' })
    const callback = await b.request(`/api/auth/oidc/callback?state=${state}&code=${code}`)
    expect(callback.status).toBe(302)
    expect(callback.headers.get('location')).toBe('/page?x=1')
    expect(b.jar.has('__Host-vasta_oidc')).toBe(false)
    expect(b.jar.has('vasta_session')).toBe(true)
    const me = await b.request('/api/auth/me')
    expect(me.status).toBe(200)
    expect(((await me.json()) as { id: string }).id).toBe(alice.id)
  })

  it('keeps the browser-binding cookie out of reach of scripts and other sites', async () => {
    const { app } = await withUser()
    const start = await app.request('/api/auth/oidc/start', { headers: { host: 'vasta.example.test', 'x-forwarded-proto': 'https' } })
    const cookie = start.headers.getSetCookie().find((line) => line.startsWith('__Host-vasta_oidc='))!
    expect(cookie).toMatch(/HttpOnly/i)
    expect(cookie).toMatch(/SameSite=Lax/i)
    expect(cookie).toMatch(/Secure/i)
    expect(cookie).toMatch(/Path=\/(;|$)/i)
    expect(cookie).toMatch(/Max-Age=600/i)
  })

  it('refuses a person nobody linked, even when their name matches an account: no session, no new account', async () => {
    const world = await withUser()
    const before = world.store.listUsers().length
    const b = browser(world.app)
    const callback = await signIn(world, b, { sub: 'stranger', claims: { preferred_username: 'alice', name: 'Alice', email: 'alice@example.test' } })
    expect(callback.headers.get('location')).toBe('/?signin=not-linked')
    expect(b.jar.has('vasta_session')).toBe(false)
    expect(b.jar.has('__Host-vasta_oidc')).toBe(false)
    expect(world.store.listUsers().length).toBe(before)
    expect((await b.request('/api/auth/me')).status).toBe(401)
  })

  it('does not take the same subject at another provider for the linked one', async () => {
    const world = await withUser()
    expect(world.accounts.userForIdentity('https://other.example.test', 'subject-alice')).toBeUndefined()
  })

  describe('state and browser binding', () => {
    it('fails without a state or code, with an unknown state, and for a reused state', async () => {
      const world = await withUser()
      const b = browser(world.app)
      await begin(b)
      for (const query of ['', '?state=abc', '?code=abc', '?state=nope&code=abc', '?error=access_denied&state=x']) {
        const response = await b.request(`/api/auth/oidc/callback${query}`)
        expect(response.headers.get('location')).toBe('/?signin=failed')
      }
      // A real sign-in, replayed with the same state.
      const c = browser(world.app)
      const location = await begin(c)
      const binding = c.jar.get('__Host-vasta_oidc')!
      const { code, state } = world.idp.approve(location, { sub: 'subject-alice' })
      expect((await c.request(`/api/auth/oidc/callback?state=${state}&code=${code}`)).headers.get('location')).toBe('/page')
      const replay = browser(world.app)
      replay.jar.set('__Host-vasta_oidc', binding)
      const again = world.idp.approve(location, { sub: 'subject-alice' })
      const response = await replay.request(`/api/auth/oidc/callback?state=${state}&code=${again.code}`)
      expect(response.headers.get('location')).toBe('/?signin=failed')
      expect(replay.jar.has('vasta_session')).toBe(false)
    })

    it('fails when the browser has no binding cookie or a wrong one, and the state is then spent', async () => {
      const world = await withUser()
      const b = browser(world.app)
      const location = await begin(b)
      const binding = b.jar.get('__Host-vasta_oidc')!
      const { code, state } = world.idp.approve(location, { sub: 'subject-alice' })
      const bare = browser(world.app)
      expect((await bare.request(`/api/auth/oidc/callback?state=${state}&code=${code}`)).headers.get('location')).toBe('/?signin=failed')

      const second = await begin(b)
      const other = world.idp.approve(second, { sub: 'subject-alice' })
      const wrong = browser(world.app)
      wrong.jar.set('__Host-vasta_oidc', `${b.jar.get('__Host-vasta_oidc')}x`)
      expect((await wrong.request(`/api/auth/oidc/callback?state=${other.state}&code=${other.code}`)).headers.get('location')).toBe('/?signin=failed')
      expect(wrong.jar.has('vasta_session')).toBe(false)
      // The state of the first attempt is gone too, even for the right browser.
      const right = browser(world.app)
      right.jar.set('__Host-vasta_oidc', binding)
      expect((await right.request(`/api/auth/oidc/callback?state=${state}&code=${code}`)).headers.get('location')).toBe('/?signin=failed')
    })

    it('fails when the provider names another issuer in the answer', async () => {
      const world = await withUser()
      const b = browser(world.app)
      const { code, state } = world.idp.approve(await begin(b), { sub: 'subject-alice' })
      const response = await b.request(`/api/auth/oidc/callback?state=${state}&code=${code}&iss=${encodeURIComponent('https://evil.example.test')}`)
      expect(response.headers.get('location')).toBe('/?signin=failed')
    })

    it('drops sign-ins that took too long', async () => {
      const idp = provider()
      let at = Date.now()
      const oidc = new OidcService({ issuer: ISSUER, clientId: CLIENT_ID, clientSecret: CLIENT_SECRET, publicUrl: PUBLIC_URL, fetch: idp.fetch, now: () => at })
      const { url, binding } = await oidc.start('/')
      const { code, state } = idp.approve(url, { sub: 's' })
      at += 11 * 60_000
      await expect(oidc.finish({ state, code, binding })).rejects.toThrow(/too long/)
    })

    it('keeps at most a thousand sign-ins under way, forgetting the oldest', async () => {
      const idp = provider()
      const oidc = new OidcService({ issuer: ISSUER, clientId: CLIENT_ID, clientSecret: CLIENT_SECRET, publicUrl: PUBLIC_URL, fetch: idp.fetch })
      const first = await oidc.start('/')
      for (let i = 0; i < 1000; i++) await oidc.start('/')
      const { code, state } = idp.approve(first.url, { sub: 's' })
      await expect(oidc.finish({ state, code, binding: first.binding })).rejects.toThrow(/unknown/)
    })
  })

  describe('the code exchange', () => {
    it('sends the PKCE verifier, and fails when the provider rejects it', async () => {
      const world = await withUser()
      const b = browser(world.app)
      const ok = await signIn(world, b, { sub: 'subject-alice' })
      expect(ok.headers.get('location')).toBe('/page')
      const c = browser(world.app)
      const bad = await signIn(world, c, { sub: 'subject-alice', challenge: createHash('sha256').update('another verifier').digest('base64url') })
      expect(bad.headers.get('location')).toBe('/?signin=failed')
      expect(c.jar.has('vasta_session')).toBe(false)
    })

    it('fails when the client secret is wrong', async () => {
      const idp = provider()
      const oidc = new OidcService({ issuer: ISSUER, clientId: CLIENT_ID, clientSecret: 'wrong', publicUrl: PUBLIC_URL, fetch: idp.fetch })
      const { url, binding } = await oidc.start('/')
      const { code, state } = idp.approve(url, { sub: 's' })
      await expect(oidc.finish({ state, code, binding })).rejects.toThrow(/401/)
    })

    it('fails when the provider names a different issuer in its discovery document', async () => {
      const world = setup({ issuer: 'https://id.other.test' })
      const start = await browser(world.app).request('/api/auth/oidc/start')
      expect(start.headers.get('location')).toBe('/?signin=failed')
    })
  })

  describe('the ID token', () => {
    const failing: [string, Grant][] = [
      ['a signature by another key', { sub: 'subject-alice', signing: 'badsignature' }],
      ['another issuer', { sub: 'subject-alice', claims: { iss: 'https://evil.example.test' } }],
      ['another audience', { sub: 'subject-alice', claims: { aud: 'someone-else' } }],
      ['several audiences without azp', { sub: 'subject-alice', claims: { aud: [CLIENT_ID, 'someone-else'] } }],
      ['one audience with another azp', { sub: 'subject-alice', claims: { azp: 'someone-else' } }],
      ['several audiences with another azp', { sub: 'subject-alice', claims: { aud: [CLIENT_ID, 'someone-else'], azp: 'someone-else' } }],
      ['an expiry in the past', { sub: 'subject-alice', claims: { exp: Math.floor(Date.now() / 1000) - 3600 } }],
      ['a date in the future', { sub: 'subject-alice', claims: { iat: Math.floor(Date.now() / 1000) + 3600 } }],
      ['another nonce', { sub: 'subject-alice', claims: { nonce: 'not-the-one' } }],
      ['no nonce', { sub: 'subject-alice', claims: { nonce: undefined } }],
      ['algorithm none', { sub: 'subject-alice', signing: 'none' }],
      ['HS256 signed with the client secret', { sub: 'subject-alice', signing: 'hs256' }],
      ['a key id the provider does not publish', { sub: 'subject-alice', signing: 'unknown-kid' }],
      ['an empty subject', { sub: '' }],
    ]
    it.each(failing)('is refused with %s', async (_name, grant) => {
      const world = await withUser()
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
      const b = browser(world.app)
      const callback = await signIn(world, b, grant)
      expect(callback.headers.get('location')).toBe('/?signin=failed')
      expect(b.jar.has('vasta_session')).toBe(false)
      // The log says why, and never shows the token or the secret.
      expect(String(warn.mock.calls.at(-1)?.[0])).toMatch(/^OpenID Connect sign-in failed: /)
      expect(JSON.stringify(warn.mock.calls)).not.toContain(CLIENT_SECRET)
      warn.mockRestore()
    })

    it('accepts ES256, PS256, and several audiences with the right azp', async () => {
      const world = await withUser()
      for (const grant of [
        { sub: 'subject-alice', signing: 'es256' },
        { sub: 'subject-alice', signing: 'ps256' },
        { sub: 'subject-alice', claims: { aud: ['someone-else', CLIENT_ID], azp: CLIENT_ID } },
      ] satisfies Grant[]) {
        const b = browser(world.app)
        expect((await signIn(world, b, grant)).headers.get('location')).toBe('/page')
        expect((await b.request('/api/auth/me')).status).toBe(200)
      }
    })

    it('fetches the keys once, and again for an unknown key id at most once a minute', async () => {
      const world = await withUser()
      const keyFetches = () => world.idp.calls.filter((call) => call === 'GET /.well-known/jwks.json').length
      await signIn(world, browser(world.app), { sub: 'subject-alice' })
      await signIn(world, browser(world.app), { sub: 'subject-alice' })
      expect(keyFetches()).toBe(1)
      vi.spyOn(console, 'warn').mockImplementation(() => {})
      await signIn(world, browser(world.app), { sub: 'subject-alice', signing: 'unknown-kid' })
      expect(keyFetches()).toBe(1)
      vi.restoreAllMocks()
    })
  })

  describe('where the person goes next', () => {
    it.each(['//evil.example', 'https://evil.example', '/\\evil.example', '/ok\\path', 'page', '/line\nbreak', ''])('ignores %j', async (next) => {
      const world = await withUser()
      const callback = await signIn(world, browser(world.app), { sub: 'subject-alice' }, next)
      expect(callback.headers.get('location')).toBe('/')
    })

    it('keeps a path on this server', () => {
      expect(cleanNext('/space/abc?x=1#top')).toBe('/space/abc?x=1#top')
      expect(cleanNext(undefined)).toBe('/')
    })
  })

  describe('the address the sign-in starts from', () => {
    it('sends a visit through another address to the public one once', async () => {
      const { app } = await withUser()
      const elsewhere = browser(app, '10.0.1.32:5174')
      const hop = await elsewhere.request('/api/auth/oidc/start?next=%2Fpage')
      expect(hop.status).toBe(302)
      expect(hop.headers.get('location')).toBe(`${PUBLIC_URL}/api/auth/oidc/start?next=%2Fpage&at=1`)
      expect(elsewhere.jar.has('__Host-vasta_oidc')).toBe(false)
      const arrived = await elsewhere.request('/api/auth/oidc/start?next=%2Fpage&at=1')
      expect(arrived.headers.get('location')).toMatch(new RegExp(`^${ISSUER}/authorize\\?`))
      expect(elsewhere.jar.has('__Host-vasta_oidc')).toBe(true)
    })

    it('goes straight on at the public address, and honours the forwarded host', async () => {
      const { app } = await withUser()
      const direct = await app.request('/api/auth/oidc/start', { headers: { host: '127.0.0.1:5174', 'x-forwarded-host': 'vasta.example.test', 'x-forwarded-proto': 'https' } })
      expect(direct.headers.get('location')).toMatch(new RegExp(`^${ISSUER}/authorize\\?`))
      const plain = await app.request('/api/auth/oidc/start', { headers: { host: 'vasta.example.test' } })
      expect(plain.headers.get('location')).toContain('at=1')
    })
  })

  describe('without the feature', () => {
    it('offers no methods and has no routes', async () => {
      const { app } = setup({ oidc: false })
      const b = browser(app)
      expect(await (await b.request('/api/auth/methods')).json()).toEqual({})
      expect((await b.request('/api/auth/oidc/start')).status).toBe(404)
      expect((await b.request('/api/auth/oidc/callback?state=a&code=b')).status).toBe(404)
    })

    it('lists the method when it is on', async () => {
      const { app } = await withUser()
      expect(await (await browser(app).request('/api/auth/methods')).json()).toEqual({ oidc: { name: 'Pocket ID', url: `${PUBLIC_URL}/api/auth/oidc/start` } })
    })
  })

  describe('everything else works as before', () => {
    it('still logs in with a password', async () => {
      const { app } = await withUser()
      const b = browser(app)
      const login = await b.request('/api/auth/login', { method: 'POST', headers: APP, body: JSON.stringify({ username: 'alice', password: PASSWORD }) })
      expect(login.status).toBe(200)
      expect((await b.request('/api/auth/me')).status).toBe(200)
      expect((await b.request('/api/auth/login', { method: 'POST', headers: APP, body: JSON.stringify({ username: 'alice', password: 'wrong' }) })).status).toBe(401)
    })

    it('still accepts a bearer token on app routes and the MCP endpoint', async () => {
      const { app, accounts, alice } = await withUser()
      const { secret } = accounts.createToken(alice.id, 'script', 'api')
      const bearer = { authorization: `Bearer ${secret}` }
      expect((await app.request('/api/auth/sessions', { headers: bearer })).status).toBe(200)
      expect((await app.request('/api/auth/sessions')).status).toBe(401)
      expect((await app.request('/mcp', { headers: { ...bearer, accept: 'text/event-stream' } })).status).toBe(405)
      expect((await app.request('/mcp', { method: 'POST', body: '{}' })).status).toBe(401)
    })

    it('logs out a session started through the provider', async () => {
      const world = await withUser()
      const b = browser(world.app)
      await signIn(world, b, { sub: 'subject-alice' })
      expect((await b.request('/api/auth/me')).status).toBe(200)
      expect((await b.request('/api/auth/logout', { method: 'POST', headers: APP })).status).toBe(204)
      expect((await b.request('/api/auth/me')).status).toBe(401)
    })
  })
})

describe('linked identities', () => {
  it('belong to one account only', async () => {
    const { accounts, store } = setup()
    const alice = await accounts.createUser({ username: 'alice', password: PASSWORD })
    const bob = await accounts.createUser({ username: 'bob', password: PASSWORD })
    accounts.linkIdentity(alice.id, ISSUER, 'subject-1')
    accounts.linkIdentity(alice.id, ISSUER, 'subject-1')
    expect(store.listIdentities(alice.id)).toHaveLength(1)
    expect(() => accounts.linkIdentity(bob.id, ISSUER, 'subject-1')).toThrow(AccountError)
    expect(() => accounts.linkIdentity(bob.id, ISSUER, 'subject-1')).toThrow(/alice/)
    expect(accounts.userForIdentity(ISSUER, 'subject-1')?.id).toBe(alice.id)
    accounts.linkIdentity(bob.id, ISSUER, 'subject-2')
    expect(accounts.unlinkIdentities(alice.id)).toBe(1)
    expect(accounts.userForIdentity(ISSUER, 'subject-1')).toBeUndefined()
    expect(accounts.userForIdentity(ISSUER, 'subject-2')?.id).toBe(bob.id)
  })

  it('go away with their account', async () => {
    const { accounts, store } = setup()
    const alice = await accounts.createUser({ username: 'alice', password: PASSWORD })
    accounts.linkIdentity(alice.id, ISSUER, 'subject-1')
    store.deleteUser(alice.id)
    expect(accounts.userForIdentity(ISSUER, 'subject-1')).toBeUndefined()
    expect(store.db.prepare('SELECT count(*) AS n FROM user_identities').get()).toEqual({ n: 0 })
  })
})

describe('the settings', () => {
  const full = { VASTA_OIDC_ISSUER: ISSUER, VASTA_OIDC_CLIENT_ID: CLIENT_ID, VASTA_OIDC_CLIENT_SECRET_FILE: '/run/secrets/oidc', VASTA_OIDC_PUBLIC_URL: `${PUBLIC_URL}/` }

  it('turns on with everything set, reading the secret from its file', () => {
    const read = vi.fn(() => `${CLIENT_SECRET}\n`)
    const oidc = oidcFromEnv({ ...full, VASTA_OIDC_NAME: 'Pocket ID' }, { read })
    expect(oidc?.name).toBe('Pocket ID')
    expect(oidc?.redirectUri).toBe(`${PUBLIC_URL}/api/auth/oidc/callback`)
    expect(read).toHaveBeenCalledWith('/run/secrets/oidc')
    expect(oidcFromEnv({ ...full, VASTA_OIDC_CLIENT_SECRET_FILE: undefined, VASTA_OIDC_CLIENT_SECRET: CLIENT_SECRET })?.name).toBe('OpenID Connect')
  })

  it('stays off without a word when nothing is set', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    expect(oidcFromEnv({})).toBeUndefined()
    expect(warn).not.toHaveBeenCalled()
    warn.mockRestore()
  })

  it('stays off with one warning when partly set or unreadable, never showing the secret', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    expect(oidcFromEnv({ VASTA_OIDC_ISSUER: ISSUER, VASTA_OIDC_CLIENT_SECRET: CLIENT_SECRET })).toBeUndefined()
    expect(warn).toHaveBeenCalledTimes(1)
    expect(String(warn.mock.calls[0]![0])).toMatch(/VASTA_OIDC_CLIENT_ID, VASTA_OIDC_PUBLIC_URL/)
    expect(String(warn.mock.calls[0]![0])).not.toContain(CLIENT_SECRET)
    expect(oidcFromEnv(full, { read: () => { throw new Error('ENOENT') } })).toBeUndefined()
    expect(oidcFromEnv(full, { read: () => ' \n' })).toBeUndefined()
    expect(oidcFromEnv({ ...full, VASTA_OIDC_ISSUER: 'not an address' }, { read: () => CLIENT_SECRET })).toBeUndefined()
    expect(warn).toHaveBeenCalledTimes(4)
    warn.mockRestore()
  })
})

describe('pnpm vasta user identity', () => {
  const cli = fileURLToPath(new URL('../src/cli.ts', import.meta.url))
  const at = '2026-10-18T12:00:00.000Z'

  // Each command is a process of its own, which takes a second or so on a busy machine.
  it('links, lists, refuses a second owner and unlinks', { timeout: 60_000 }, () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'vasta-cli-'))
    const store = new NodeStore(path.join(dir, 'vasta.db'))
    for (const username of ['alice', 'bob']) store.putUser({ id: username, username, name: username, createdAt: at }, 'scrypt$1024$8$1$AA==$AA==')
    store.close()
    const run = (...args: string[]) => {
      try {
        return { code: 0, out: execFileSync(process.execPath, ['--no-warnings', cli, ...args], { env: { ...process.env, VASTA_DATA: dir, VASTA_OIDC_ISSUER: '' }, encoding: 'utf8', stdio: 'pipe' }) }
      } catch (error) {
        const failed = error as { status: number; stderr: string }
        return { code: failed.status, out: failed.stderr }
      }
    }
    expect(run('user', 'identity', 'alice', 'sub-1').out).toMatch(/--issuer/)
    expect(run('user', 'identity', 'alice', 'sub-1', '--issuer', ISSUER)).toMatchObject({ code: 0 })
    expect(run('user', 'identity', 'bob', 'sub-1', '--issuer', ISSUER)).toMatchObject({ code: 1, out: expect.stringMatching(/already linked to alice/) })
    expect(run('user', 'identity', 'nobody', 'sub-1', '--issuer', ISSUER).code).toBe(1)
    const listed = run('user', 'list').out
    expect(listed).toMatch(/alice.*OpenID Connect linked/)
    expect(listed).not.toMatch(/bob.*OpenID Connect linked/)
    expect(run('user', 'identity', 'alice', '--remove').out).toMatch(/Unlinked the identity of alice/)
    expect(run('user', 'list').out).not.toMatch(/OpenID Connect linked/)
    expect(run('user', 'identity', 'bob', 'sub-1', '--issuer', ISSUER).code).toBe(0)
  })
})
