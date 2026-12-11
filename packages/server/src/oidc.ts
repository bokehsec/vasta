// Sign-in through an identity provider (OpenID Connect, authorization code flow with PKCE), for
// people who connected their own account to it in Settings; see docs/accounts.md. This module only
// proves who the provider says someone is: which account that is (if any) is decided by the caller,
// from the connections people made, never from names or email addresses.
import { createHash, createPublicKey, randomBytes, timingSafeEqual, verify, constants, type KeyObject } from 'node:crypto'
import { readFileSync } from 'node:fs'

/** Why a sign-in failed. The message is for the server's log; it never holds anything from a token. */
export class OidcError extends Error {
  /** Whether the round trip that failed was one connecting an account (known once its state was found). */
  connecting = false
}

export interface OidcOptions {
  /** The provider's address, exactly as it names itself (its `issuer`), e.g. https://id.example.com */
  issuer: string
  clientId: string
  clientSecret: string
  /** This server's public address; the return address is always `<publicUrl>/api/auth/oidc/callback`. */
  publicUrl: string
  /** The provider's name on screen (OIDC_DISPLAY_NAME). */
  name?: string
  /** For tests; defaults to the global fetch. */
  fetch?: typeof fetch
  /** Epoch milliseconds; for tests. */
  now?: () => number
}

/** How long someone has to sign in at the provider. */
const LOGIN_MINUTES = 10
/** Sign-ins under way at once; past this, the oldest are dropped. */
const MAX_PENDING = 1000
const REQUEST_TIMEOUT_MS = 10_000
const DISCOVERY_TTL_MS = 3_600_000
/** A provider's keys are refetched for an unknown key id at most this often. */
const JWKS_REFETCH_MS = 60_000
/** Clock differences between this server and the provider that are let through. */
const LEEWAY_SECONDS = 60

/** The signing algorithms accepted: never `none`, never a shared secret (HS*). */
const ALGORITHMS = {
  RS256: { kty: 'RSA', hash: 'sha256' },
  PS256: { kty: 'RSA', hash: 'sha256' },
  ES256: { kty: 'EC', hash: 'sha256', crv: 'P-256' },
  ES384: { kty: 'EC', hash: 'sha384', crv: 'P-384' },
} as const
type Algorithm = keyof typeof ALGORITHMS

interface Discovery {
  authorization: string
  token: string
  jwks: string
  fetchedAt: number
}

/** Who started a round trip to connect their account, and from which session: only that one may finish it. */
export interface LinkOwner {
  userId: string
  sessionId: string
}

interface Pending {
  nonce: string
  verifier: string
  next: string
  /** Set when the round trip connects an account instead of signing in. */
  link?: LinkOwner
  bindingHash: Buffer
  expiresAt: number
}

type Jwk = Record<string, unknown> & { kid?: string }

const sha256 = (text: string) => createHash('sha256').update(text).digest()
const random = () => randomBytes(32).toString('base64url')
const same = (a: string, b: string) => timingSafeEqual(sha256(a), sha256(b))

/** Where to go after signing in: a path on this server, else the start page. */
export function cleanNext(next: string | undefined): string {
  // eslint-disable-next-line no-control-regex
  return next && next.startsWith('/') && !next.startsWith('//') && !/[\\\u0000-\u001f\u007f]/.test(next) ? next : '/'
}

export class OidcService {
  readonly name: string
  readonly publicUrl: string
  readonly issuer: string
  private readonly clientId: string
  private readonly clientSecret: string
  private readonly fetchImpl: typeof fetch
  private readonly now: () => number
  private readonly pending = new Map<string, Pending>()
  private discovery: Discovery | undefined
  private keys: { list: Jwk[]; fetchedAt: number } | undefined
  private keysRequest: Promise<Jwk[]> | undefined

  constructor(options: OidcOptions) {
    this.issuer = options.issuer
    this.clientId = options.clientId
    this.clientSecret = options.clientSecret
    this.publicUrl = options.publicUrl.replace(/\/+$/, '')
    this.name = options.name || 'OpenID Connect'
    this.fetchImpl = options.fetch ?? fetch
    this.now = options.now ?? Date.now
  }

  /** Where the provider sends people back to. */
  get redirectUri(): string {
    return `${this.publicUrl}/api/auth/oidc/callback`
  }

  /** The address that starts a sign-in, for the login screen's button. */
  get loginUrl(): string {
    return `${this.publicUrl}/api/auth/oidc/login`
  }

  /**
   * Begin a sign-in, or with `link` a round trip that connects that person's account: where to send
   * the browser, and the value that goes in its cookie so that only this browser can finish it.
   */
  async start(next: string, link?: LinkOwner): Promise<{ url: string; binding: string }> {
    const { authorization } = await this.discover()
    const state = random()
    const nonce = random()
    const verifier = random()
    const binding = random()
    this.remember(state, { nonce, verifier, next: cleanNext(next), ...(link ? { link } : {}), bindingHash: sha256(binding), expiresAt: this.now() + LOGIN_MINUTES * 60_000 })
    const url = new URL(authorization)
    for (const [key, value] of Object.entries({
      response_type: 'code',
      response_mode: 'query',
      scope: 'openid profile',
      client_id: this.clientId,
      redirect_uri: this.redirectUri,
      state,
      nonce,
      code_challenge: createHash('sha256').update(verifier).digest('base64url'),
      code_challenge_method: 'S256',
    })) url.searchParams.set(key, value)
    return { url: url.toString(), binding }
  }

  /**
   * Finish a round trip from what the provider sent back: who the provider says it is, where the
   * person was going, and (for a connect) who started it. Each state works once, even if this fails.
   */
  async finish(input: { state: string; code: string; iss?: string | undefined; binding?: string | undefined }): Promise<{ issuer: string; subject: string; next: string; link?: LinkOwner }> {
    const entry = this.pending.get(input.state)
    this.pending.delete(input.state)
    if (!entry) throw new OidcError('unknown or already used state')
    try {
      if (entry.expiresAt <= this.now()) throw new OidcError('the sign-in took too long')
      const bindingHash = sha256(input.binding ?? '')
      if (!input.binding || !timingSafeEqual(bindingHash, entry.bindingHash)) throw new OidcError('the browser that finished the sign-in is not the one that started it')
      if (input.iss !== undefined && input.iss !== this.issuer) throw new OidcError('the provider answered for another issuer')
      const idToken = await this.exchange(input.code, entry.verifier)
      const subject = await this.verifyIdToken(idToken, entry.nonce)
      return { issuer: this.issuer, subject, next: entry.next, ...(entry.link ? { link: entry.link } : {}) }
    } catch (error) {
      if (error instanceof OidcError) error.connecting = !!entry.link
      throw error
    }
  }

  /** The provider turned a round trip down (it sent an error instead of a code): forget it; whether it was a connect. */
  cancel(state: string | undefined, binding: string | undefined): boolean {
    const entry = state ? this.pending.get(state) : undefined
    // Only the browser that started it: someone else who learnt the state cannot call it off.
    if (!state || !entry || !binding || !timingSafeEqual(sha256(binding), entry.bindingHash)) return false
    this.pending.delete(state)
    return !!entry.link
  }

  private remember(state: string, entry: Pending) {
    const at = this.now()
    for (const [key, other] of this.pending) if (other.expiresAt <= at) this.pending.delete(key)
    // Maps keep insertion order: the first keys are the oldest.
    while (this.pending.size >= MAX_PENDING) this.pending.delete(this.pending.keys().next().value!)
    this.pending.set(state, entry)
  }

  // The provider -----------------------------------------------------------------

  /** GET or POST to the provider; JSON back. Plain fetch: the provider is the operator's choice, often on a private address. */
  private async request(url: string, init: RequestInit = {}): Promise<unknown> {
    let response: Response
    try {
      response = await this.fetchImpl(url, { ...init, redirect: 'error', signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) })
    } catch {
      throw new OidcError(`could not reach ${new URL(url).host}`)
    }
    if (!response.ok) throw new OidcError(`${new URL(url).host} answered ${response.status}`)
    try {
      return await response.json()
    } catch {
      throw new OidcError(`${new URL(url).host} did not answer with JSON`)
    }
  }

  /** The provider's addresses, from its discovery document (kept for an hour). */
  private async discover(): Promise<Discovery> {
    if (this.discovery && this.now() - this.discovery.fetchedAt < DISCOVERY_TTL_MS) return this.discovery
    const document = (await this.request(`${this.issuer.replace(/\/+$/, '')}/.well-known/openid-configuration`)) as Record<string, unknown> | null
    if (!document || typeof document !== 'object' || document.issuer !== this.issuer) throw new OidcError('the provider names a different issuer than the one configured')
    // Providers on plain http are for development; the configured issuer decides.
    const allowHttp = this.issuer.startsWith('http:')
    const endpoint = (key: string) => {
      const value = document[key]
      if (typeof value !== 'string') throw new OidcError(`the provider's discovery document has no ${key}`)
      let url: URL
      try {
        url = new URL(value)
      } catch {
        throw new OidcError(`the provider's ${key} is not an address`)
      }
      if (url.protocol !== 'https:' && !(allowHttp && url.protocol === 'http:')) throw new OidcError(`the provider's ${key} is not https`)
      return value
    }
    this.discovery = { authorization: endpoint('authorization_endpoint'), token: endpoint('token_endpoint'), jwks: endpoint('jwks_uri'), fetchedAt: this.now() }
    return this.discovery
  }

  /** The ID token for an authorization code. */
  private async exchange(code: string, verifier: string): Promise<string> {
    const { token } = await this.discover()
    const credentials = Buffer.from(`${encodeURIComponent(this.clientId)}:${encodeURIComponent(this.clientSecret)}`).toString('base64')
    const answer = (await this.request(token, {
      method: 'POST',
      headers: { authorization: `Basic ${credentials}`, 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' },
      body: new URLSearchParams({ grant_type: 'authorization_code', code, redirect_uri: this.redirectUri, code_verifier: verifier }).toString(),
    })) as { id_token?: unknown } | null
    if (!answer || typeof answer.id_token !== 'string' || !answer.id_token) throw new OidcError('the provider sent no ID token')
    return answer.id_token
  }

  /** The provider's signing keys; once a minute at most it fetches them again for a key id it does not know. */
  private async signingKeys(refresh: boolean): Promise<Jwk[]> {
    if (this.keys && !refresh) return this.keys.list
    this.keysRequest ??= this.discover()
      .then(({ jwks }) => this.request(jwks))
      .then((body) => {
        const list = (body as { keys?: unknown } | null)?.keys
        if (!Array.isArray(list)) throw new OidcError('the provider has no signing keys')
        this.keys = { list: list.filter((key): key is Jwk => !!key && typeof key === 'object'), fetchedAt: this.now() }
        return this.keys.list
      })
      .finally(() => {
        this.keysRequest = undefined
      })
    return this.keysRequest
  }

  private async findKey(kid: string | undefined, alg: Algorithm): Promise<KeyObject> {
    const matches = (list: Jwk[]) => {
      const spec = ALGORITHMS[alg]
      const usable = list.filter((key) => key.kty === spec.kty && (key.use === undefined || key.use === 'sig') && (!('crv' in spec) || key.crv === spec.crv))
      return kid === undefined ? (usable.length === 1 ? usable[0] : undefined) : usable.find((key) => key.kid === kid)
    }
    let key = matches(await this.signingKeys(false))
    if (!key && this.keys && this.now() - this.keys.fetchedAt >= JWKS_REFETCH_MS) key = matches(await this.signingKeys(true))
    if (!key) throw new OidcError('the ID token is signed with a key the provider does not publish')
    try {
      return createPublicKey({ key: key as never, format: 'jwk' })
    } catch {
      throw new OidcError('the provider published a signing key that cannot be read')
    }
  }

  /** The `sub` of an ID token whose signature and claims all check out. */
  private async verifyIdToken(idToken: string, nonce: string): Promise<string> {
    const parts = idToken.split('.')
    if (parts.length !== 3 || parts.some((part) => !part || !/^[\w-]+$/.test(part))) throw new OidcError('the ID token is not a signed token')
    const json = (part: string): Record<string, unknown> => {
      try {
        const value: unknown = JSON.parse(Buffer.from(part, 'base64url').toString('utf8'))
        if (value && typeof value === 'object' && !Array.isArray(value)) return value as Record<string, unknown>
      } catch {
        // falls through
      }
      throw new OidcError('the ID token is not readable')
    }
    const header = json(parts[0]!)
    const claims = json(parts[1]!)
    const alg = header.alg
    if (typeof alg !== 'string' || !Object.hasOwn(ALGORITHMS, alg)) throw new OidcError('the ID token uses a signing algorithm that is not accepted')
    const key = await this.findKey(typeof header.kid === 'string' ? header.kid : undefined, alg as Algorithm)
    const data = Buffer.from(`${parts[0]}.${parts[1]}`)
    const signature = Buffer.from(parts[2]!, 'base64url')
    const { hash } = ALGORITHMS[alg as Algorithm]
    const options =
      alg === 'PS256' ? { key, padding: constants.RSA_PKCS1_PSS_PADDING, saltLength: 32 } : alg === 'RS256' ? { key } : { key, dsaEncoding: 'ieee-p1363' as const }
    let signed = false
    try {
      signed = verify(hash, data, options, signature)
    } catch {
      // a malformed signature is a bad one
    }
    if (!signed) throw new OidcError('the ID token’s signature is wrong')

    if (claims.iss !== this.issuer) throw new OidcError('the ID token comes from another issuer')
    const audiences = Array.isArray(claims.aud) ? claims.aud : [claims.aud]
    if (!audiences.includes(this.clientId)) throw new OidcError('the ID token is for another client')
    if ((audiences.length > 1 || claims.azp !== undefined) && claims.azp !== this.clientId) throw new OidcError('the ID token was issued to another client')
    const at = this.now() / 1000
    if (typeof claims.exp !== 'number' || claims.exp + LEEWAY_SECONDS <= at) throw new OidcError('the ID token has expired')
    if (typeof claims.iat !== 'number' || claims.iat - LEEWAY_SECONDS > at) throw new OidcError('the ID token is dated in the future')
    if (typeof claims.nonce !== 'string' || !same(claims.nonce, nonce)) throw new OidcError('the ID token answers a different sign-in (nonce)')
    if (typeof claims.sub !== 'string' || !claims.sub || claims.sub.length > 255) throw new OidcError('the ID token has no usable subject')
    return claims.sub
  }
}

/**
 * The service the settings describe, or undefined when OpenID Connect is off. Partly set or
 * unreadable settings log one warning (never the secret) and leave it off: a wrong setting must not
 * stop the server, or lock people out of password login.
 */
export function oidcFromEnv(env: Record<string, string | undefined>, options: { fetch?: typeof fetch; read?: (file: string) => string } = {}): OidcService | undefined {
  const text = (key: string) => env[key]?.trim() || undefined
  const issuer = text('OIDC_ISSUER')
  const clientId = text('OIDC_CLIENT_ID')
  const publicUrl = text('OIDC_PUBLIC_URL')
  const secretFile = text('OIDC_CLIENT_SECRET_FILE')
  let secret = text('OIDC_CLIENT_SECRET')
  if (!issuer && !clientId && !publicUrl && !secretFile && !secret) return undefined
  const off = (why: string) => {
    console.warn(`OpenID Connect sign-in is off: ${why}`)
    return undefined
  }
  if (secretFile) {
    try {
      secret = (options.read ?? ((file: string) => readFileSync(file, 'utf8')))(secretFile).trim() || undefined
    } catch {
      return off('OIDC_CLIENT_SECRET_FILE cannot be read')
    }
  }
  const missing = [
    ['OIDC_ISSUER', issuer],
    ['OIDC_CLIENT_ID', clientId],
    ['OIDC_CLIENT_SECRET_FILE (or OIDC_CLIENT_SECRET)', secret],
    ['OIDC_PUBLIC_URL', publicUrl],
  ].filter(([, value]) => !value).map(([key]) => key)
  if (missing.length) return off(`${missing.join(', ')} ${missing.length === 1 ? 'is' : 'are'} not set or empty`)
  const isAddress = (value: string) => /^https?:\/\/[^\s/]+/.test(value) && URL.canParse(value)
  if (!isAddress(issuer!)) return off('OIDC_ISSUER is not an http(s) address')
  if (!isAddress(publicUrl!)) return off('OIDC_PUBLIC_URL is not an http(s) address')
  return new OidcService({ issuer: issuer!, clientId: clientId!, clientSecret: secret!, publicUrl: publicUrl!, name: text('OIDC_DISPLAY_NAME')?.slice(0, 60) ?? 'OpenID Connect', ...(options.fetch ? { fetch: options.fetch } : {}) })
}
