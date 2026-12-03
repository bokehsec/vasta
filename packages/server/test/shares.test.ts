// Public links to pages (shares.ts, docs/sharing.md): the member API, the page and its pictures at
// /s/<code>, and what ends a link (stop, expiry, the trash on any path, a template, a purge).
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { describe, expect, it } from 'vitest'
import { builtinTypeId, createBuiltinTypes, newObject, newType, type ObjectRecord, type ObjectType } from '@vasta/core'
import type { MediaBody } from '@vasta/core/media'
import { NodeMediaStore } from '@vasta/core/media-node'
import { NodeStore } from '@vasta/core/node'
import { createApp } from '../src/app.ts'
import { Device, asUser, paragraphs } from './helpers.ts'

/** Files on disk that count the bodies it hands out, and those closed again (read to the end or cancelled). */
class CountingMedia extends NodeMediaStore {
  opened = 0
  closed = 0

  override async get(key: string, range?: string): Promise<MediaBody | undefined> {
    const file = await super.get(key, range)
    if (!file) return file
    this.opened++
    const reader = file.body.getReader()
    let open = true
    const close = () => {
      if (open) this.closed++
      open = false
    }
    const body = new ReadableStream<Uint8Array>({
      pull: async (controller) => {
        const { done, value } = await reader.read()
        if (done) {
          close()
          controller.close()
        } else controller.enqueue(value)
      },
      cancel: async (reason) => {
        close()
        await reader.cancel(reason)
      },
    })
    return { ...file, body }
  }
}

const json = (body: unknown, method = 'POST') => ({ method, body: JSON.stringify(body), headers: { 'content-type': 'application/json' } })
type ShareAnswer = { code: string; objectId: string; createdAt: string; expiresAt: string | null }
const NOT_SHARED = 'This page is no longer shared.'

function setup() {
  const store = new NodeStore(':memory:')
  const clock = { at: '2026-12-03T12:00:00.000Z' }
  for (const id of ['s', 'other']) {
    store.putSpace({ id, name: id, sidebar: [], createdAt: clock.at })
    for (const type of createBuiltinTypes(id, clock.at)) store.putType(type)
  }
  const media = new CountingMedia(mkdtempSync(path.join(tmpdir(), 'vasta-shares-')))
  const app = createApp({ store, media, now: () => clock.at })
  const member = asUser(app, store, { username: 'mia', spaces: ['s'] })
  store.putUser({ ...member.user, name: 'Mia', timeZone: 'America/Toronto' }, 'scrypt$1024$8$1$AA==$AA==')
  const stranger = asUser(app, store, { username: 'sam', spaces: ['other'] })
  const type = (system: 'page' | 'image' | 'query', spaceId = 's') => store.getType(builtinTypeId(spaceId, system)) as ObjectType
  const put = (system: 'page' | 'image' | 'query', data: Partial<ObjectRecord>, spaceId = 's') =>
    store.putObject(newObject(type(system, spaceId), data, `${system}-${Math.random().toString(36).slice(2)}`, clock.at))
  return { store, clock, media, app, member, stranger, put }
}

type Request = (input: string, init?: RequestInit) => Response | Promise<Response>
const share = async (request: Request, id: string, expiresInDays: null | 7 | 30 = null) =>
  (await (await request(`/api/objects/${id}/share`, json({ expiresInDays }, 'PUT'))).json()) as ShareAnswer
/** Change when the link with `code` stops working. */
const setExpiry = (request: Request, id: string, code: string, expiresInDays: null | 7 | 30) => request(`/api/objects/${id}/share`, json({ expiresInDays, code }, 'PUT'))

describe('public links', () => {
  it('starts, stops and starts again with a new code; the old one stays dead', async () => {
    const { app, member, put } = setup()
    const page = put('page', { title: 'Trip plan', content: { body: paragraphs('Day one: the coast') as never } })
    expect(await (await member.request(`/api/objects/${page.id}/share`)).json()).toBeNull()

    const first = await share(member.request, page.id)
    expect(first.code).toMatch(/^[A-Za-z0-9_-]{32}$/)
    expect(first.expiresAt).toBeNull()
    expect(await (await member.request(`/api/objects/${page.id}/share`)).json()).toEqual(first)
    // Starting again answers the link as it is, never changing it.
    expect(await share(member.request, page.id, 30)).toEqual(first)

    const open = await app.request(`/s/${first.code}`)
    expect(open.status).toBe(200)
    const html = await open.text()
    expect(html).toContain('<h1>Trip plan</h1>')
    expect(html).toContain('Day one: the coast')
    expect(html).toContain('Shared by Mia · updated 3 Dec 2026')

    expect((await member.request(`/api/objects/${page.id}/share`, { method: 'DELETE' })).status).toBe(204)
    expect(await (await member.request(`/api/objects/${page.id}/share`)).json()).toBeNull()
    const stopped = await app.request(`/s/${first.code}`)
    expect(stopped.status).toBe(404)

    const second = await share(member.request, page.id)
    expect(second.code).not.toBe(first.code)
    expect((await app.request(`/s/${first.code}`)).status).toBe(404)
    expect((await app.request(`/s/${second.code}`)).status).toBe(200)
  })

  it('expires: the link stops working and is no longer listed', async () => {
    const { app, member, clock, put } = setup()
    const page = put('page', { title: 'Week' })
    const answer = await share(member.request, page.id, 7)
    expect(answer.expiresAt).toBe('2026-12-10T12:00:00.000Z')
    const change = async (days: null | 7 | 30) => ((await (await setExpiry(member.request, page.id, answer.code, days)).json()) as ShareAnswer).expiresAt
    expect(await change(30)).toBe('2027-01-02T12:00:00.000Z')
    expect(await change(null)).toBeNull()
    expect(await change(7)).toBe('2026-12-10T12:00:00.000Z')

    clock.at = '2026-12-10T11:59:59.000Z'
    expect((await app.request(`/s/${answer.code}`)).status).toBe(200)
    clock.at = '2026-12-10T12:00:00.000Z'
    expect((await app.request(`/s/${answer.code}`)).status).toBe(404)
    expect(await (await member.request(`/api/objects/${page.id}/share`)).json()).toBeNull()
    expect(await (await member.request('/api/shares?space=s')).json()).toEqual([])
  })

  it('lists a space’s links with titles and who shared them; only members reach them', async () => {
    const { member, stranger, put } = setup()
    const page = put('page', { title: 'Recipes' })
    const daily = put('page', { title: '' })
    const one = await share(member.request, page.id)
    await share(member.request, daily.id, 30)
    const list = (await (await member.request('/api/shares?space=s')).json()) as (ShareAnswer & { title: string; sharedBy: string })[]
    expect(list.map((s) => [s.title, s.sharedBy, s.expiresAt !== null]).sort()).toEqual([['Recipes', 'Mia', false], ['Untitled', 'Mia', true]])
    expect(list.find((s) => s.objectId === page.id)?.code).toBe(one.code)

    expect((await stranger.request('/api/shares?space=s')).status).toBe(404)
    expect((await stranger.request(`/api/objects/${page.id}/share`)).status).toBe(404)
    expect((await stranger.request(`/api/objects/${page.id}/share`, json({ expiresInDays: null }, 'PUT'))).status).toBe(404)
    expect((await stranger.request(`/api/objects/${page.id}/share`, { method: 'DELETE' })).status).toBe(404)
    expect(await (await member.request(`/api/objects/${page.id}/share`)).json()).toEqual(one)
    expect((await member.request('/api/objects/nope/share')).status).toBe(404)
    expect((await member.request(`/api/objects/${page.id}/share`, json({ expiresInDays: 5 }, 'PUT'))).status).toBe(400)
  })

  it('ends for good when the page goes to the trash; restoring it does not bring it back', async () => {
    const { app, member, put, store } = setup()
    const page = put('page', { title: 'Old notes' })
    const answer = await share(member.request, page.id)
    expect((await member.request(`/api/objects/${page.id}`, { method: 'DELETE' })).status).toBe(204)
    expect((await app.request(`/s/${answer.code}`)).status).toBe(404)
    expect(await (await member.request(`/api/objects/${page.id}/share`)).json()).toBeNull()
    // Not shareable while in the trash.
    expect((await member.request(`/api/objects/${page.id}/share`, json({ expiresInDays: null }, 'PUT'))).status).toBe(400)

    await member.request(`/api/objects/${page.id}/restore`, { method: 'POST' })
    expect((await app.request(`/s/${answer.code}`)).status).toBe(404)
    expect(await (await member.request(`/api/objects/${page.id}/share`)).json()).toBeNull()
    expect(store.db.prepare('SELECT count(*) AS n FROM shares').get()).toEqual({ n: 0 })
  })

  it('ends when a device trashes the page through the sync', async () => {
    const { app, member, put } = setup()
    const page = put('page', { title: 'Synced' })
    const answer = await share(member.request, page.id)
    const phone = new Device('phone', member.request)
    await phone.sync.sync()
    phone.store.trashObject(page.id, new Date().toISOString())
    expect((await phone.sync.sync()).refused).toEqual([])
    expect((await app.request(`/s/${answer.code}`)).status).toBe(404)

    phone.store.untrashObject(page.id, new Date().toISOString())
    await phone.sync.sync()
    expect(((await (await member.request(`/api/objects/${page.id}`)).json()) as ObjectRecord).deletedAt).toBeUndefined()
    expect((await app.request(`/s/${answer.code}`)).status).toBe(404)
  })

  it('shows the title, cover and text only: no properties, comments, tags or links to other pages', async () => {
    const { app, member, put, store } = setup()
    const other = put('page', { title: 'Secret neighbour', content: { body: paragraphs('neighbour text') as never } })
    const tag = put('page', { title: 'TagTitle' })
    const page = put('page', {
      title: 'Public <page>',
      tagIds: [tag.id],
      props: { 'comment:c1': { kind: 'comment', value: { author: member.user.id, at: '2026-12-01T00:00:00.000Z', text: 'private comment' } }, note: { kind: 'text', value: 'private property' } } as never,
      content: { body: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'See ' }, { type: 'mention', attrs: { objectId: other.id, label: 'old label' } }] }, { type: 'objectEmbed', attrs: { objectId: other.id, display: 'card' } }] } },
    })
    store.putObject({ ...store.getObject(page.id)!, coverUrl: 'https://example.com/cover.png' })
    const answer = await share(member.request, page.id)
    const response = await app.request(`/s/${answer.code}`)
    const html = await response.text()
    expect(html).toContain('<title>Public &lt;page&gt;</title>')
    expect(html).toContain('<span class="mention">Secret neighbour</span>')
    expect(html).toContain('<div class="card">Secret neighbour</div>')
    for (const hidden of ['private comment', 'private property', 'TagTitle', 'neighbour text', 'example.com', other.id, '<script']) expect(html).not.toContain(hidden)
    expect(html).not.toMatch(/<a /)

    // Security headers.
    expect(response.headers.get('content-type')).toBe('text/html; charset=utf-8')
    expect(response.headers.get('x-robots-tag')).toBe('noindex, nofollow')
    expect(response.headers.get('referrer-policy')).toBe('no-referrer')
    expect(response.headers.get('x-content-type-options')).toBe('nosniff')
    expect(response.headers.get('cache-control')).toBe('no-store')
    expect(response.headers.get('content-security-policy')).toBe("default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'")
  })

  it('serves only the pictures that page shows, and only pictures', async () => {
    const { app, member, put, media, store } = setup()
    const png = (n: number) => new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, n])
    const coverFile = await media.put(png(1), 'cover.png')
    const embedFile = await media.put(png(2), 'embed.jpg')
    const elsewhereFile = await media.put(png(3), 'elsewhere.png')
    const pdfFile = await media.put(new Uint8Array([37, 80, 68, 70]), 'doc.pdf')
    const svgFile = await media.put(new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'), 'evil.svg')
    const image = put('image', { title: 'Embedded picture', media: { file: embedFile, width: 640, height: 480 } })
    const pdf = put('page', { title: 'A PDF', media: { file: pdfFile } })
    const svg = put('image', { title: 'svg', media: { file: svgFile } })
    const elsewhere = put('image', { title: 'Elsewhere', media: { file: elsewhereFile } })
    const otherPage = put('page', { title: 'Other page', content: { body: { type: 'doc', content: [{ type: 'objectEmbed', attrs: { objectId: elsewhere.id } }] } } })
    const page = put('page', {
      title: 'Album',
      coverUrl: `/media/${coverFile.key}`,
      content: { body: { type: 'doc', content: ['image', 'pdf', 'svg'].map((which) => ({ type: 'objectEmbed', attrs: { objectId: { image: image.id, pdf: pdf.id, svg: svg.id }[which] } })) } } as never,
    })
    const answer = await share(member.request, page.id)
    const other = await share(member.request, otherPage.id)
    const html = await (await app.request(`/s/${answer.code}`)).text()
    expect(html).toContain(`<img src="/s/${answer.code}/media/${coverFile.key}" alt="">`)
    expect(html).toContain(`<img src="/s/${answer.code}/media/${embedFile.key}" alt="" width="640" height="480">`)
    expect(html).not.toContain(svgFile.key)

    const cover = await app.request(`/s/${answer.code}/media/${coverFile.key}`)
    expect(cover.status).toBe(200)
    expect(cover.headers.get('content-type')).toBe('image/png')
    expect(cover.headers.get('x-content-type-options')).toBe('nosniff')
    expect(cover.headers.get('cache-control')).toBe('no-store')
    expect(new Uint8Array(await cover.arrayBuffer())).toEqual(png(1))
    expect((await app.request(`/s/${answer.code}/media/${embedFile.key}`)).headers.get('content-type')).toBe('image/jpeg')

    // A real key another shared page uses, a PDF, an SVG, nonsense: the same 404.
    const bodies = new Set<string>()
    for (const url of [`/s/${answer.code}/media/${elsewhereFile.key}`, `/s/${answer.code}/media/${pdfFile.key}`, `/s/${answer.code}/media/${svgFile.key}`, `/s/${answer.code}/media/..%2Fvasta.db`, `/s/${other.code.slice(1)}x/media/${elsewhereFile.key}`]) {
      const response = await app.request(url)
      expect(response.status, url).toBe(404)
      bodies.add(await response.text())
    }
    expect(bodies.size).toBe(1)
    expect((await app.request(`/s/${other.code}/media/${elsewhereFile.key}`)).status).toBe(200)

    // A picture the page stops showing is no longer served.
    store.putObject({ ...store.getObject(page.id)!, coverUrl: undefined as never })
    expect((await app.request(`/s/${answer.code}/media/${coverFile.key}`)).status).toBe(404)
  })

  it('answers every link that does not work with the same 404 page', async () => {
    const { app, member, put, clock } = setup()
    const make = async (title: string, days: null | 7 = null) => {
      const page = put('page', { title })
      return { page, code: (await share(member.request, page.id, days)).code }
    }
    const stopped = await make('Stopped')
    await member.request(`/api/objects/${stopped.page.id}/share`, { method: 'DELETE' })
    const trashed = await make('Trashed')
    await member.request(`/api/objects/${trashed.page.id}`, { method: 'DELETE' })
    const expired = await make('Expired', 7)
    clock.at = '2026-12-20T12:00:00.000Z'
    const bodies = new Set<string>()
    for (const code of ['A'.repeat(32), 'short', stopped.code, trashed.code, expired.code, '<script>']) {
      const response = await app.request(`/s/${encodeURIComponent(code)}`)
      expect(response.status).toBe(404)
      expect(response.headers.get('x-robots-tag')).toBe('noindex, nofollow')
      expect(response.headers.get('cache-control')).toBe('no-store')
      bodies.add(await response.text())
    }
    expect(bodies.size).toBe(1)
    expect([...bodies][0]).toContain(NOT_SHARED)
  })

  it('keeps starting and changing apart: a change to a link that is gone makes no new one', async () => {
    const { app, member, put } = setup()
    const page = put('page', { title: 'Stale dialog' })
    // A change before any link: 409, nothing made.
    const none = await setExpiry(member.request, page.id, 'A'.repeat(32), 7)
    expect(none.status).toBe(409)
    expect(await none.json()).toEqual({ error: 'this link is no longer shared' })
    expect(await (await member.request(`/api/objects/${page.id}/share`)).json()).toBeNull()

    const first = await share(member.request, page.id)
    expect((await setExpiry(member.request, page.id, first.code, 30)).status).toBe(200)
    // Someone else stops it; a dialog still showing it changes its expiry: still off.
    await member.request(`/api/objects/${page.id}/share`, { method: 'DELETE' })
    expect((await setExpiry(member.request, page.id, first.code, 7)).status).toBe(409)
    expect(await (await member.request(`/api/objects/${page.id}/share`)).json()).toBeNull()
    // Shared again since: the old code changes nothing either.
    const second = await share(member.request, page.id)
    expect((await setExpiry(member.request, page.id, first.code, 7)).status).toBe(409)
    expect(await (await member.request(`/api/objects/${page.id}/share`)).json()).toEqual(second)
    expect((await app.request(`/s/${first.code}`)).status).toBe(404)
  })

  it('refuses a body without a valid expiresInDays', async () => {
    const { member, put } = setup()
    const page = put('page', { title: 'Strict' })
    const send = (body: string) => member.request(`/api/objects/${page.id}/share`, { method: 'PUT', body, headers: { 'content-type': 'application/json' } })
    for (const body of ['{not json', 'null', '[]', '"x"', '{}', '{"expiresInDays":5}', '{"expiresInDays":"7"}', '{"expiresInDays":null,"code":7}']) {
      expect((await send(body)).status, body).toBe(400)
    }
    expect(await (await member.request(`/api/objects/${page.id}/share`)).json()).toBeNull()
    expect((await send('{"expiresInDays":null}')).status).toBe(200)
  })

  it('leaves no file open after a HEAD, on the shared and the members’ media routes', async () => {
    const { app, member, put, media } = setup()
    const picture = await media.put(new Uint8Array(300_000).fill(7), 'big.png')
    const page = put('page', { title: 'Big', coverUrl: `/media/${picture.key}` })
    const { code } = await share(member.request, page.id)
    for (let i = 0; i < 20; i++) {
      const shared = await app.request(`/s/${code}/media/${picture.key}`, { method: 'HEAD' })
      expect(shared.status).toBe(200)
      expect(shared.headers.get('content-length')).toBe('300000')
      const own = await member.request(`/media/${picture.key}`, { method: 'HEAD' })
      expect(own.status).toBe(200)
      expect(own.headers.get('content-length')).toBe('300000')
      const part = await member.request(`/media/${picture.key}`, { method: 'HEAD', headers: { range: 'bytes=0-9' } })
      expect(part.status).toBe(206)
    }
    expect(media.opened).toBe(60)
    expect(media.closed).toBe(60)
    // A GET read to the end closes its file too.
    expect((await (await app.request(`/s/${code}/media/${picture.key}`)).arrayBuffer()).byteLength).toBe(300_000)
    expect(media.closed).toBe(media.opened)
  })

  it('ends for good when the space goes to the trash; restoring the space does not bring it back', async () => {
    const { app, member, put, store } = setup()
    store.putMember({ spaceId: 'other', userId: member.user.id, role: 'owner', createdAt: '2026-12-03T12:00:00.000Z' })
    const page = put('page', { title: 'In a space' })
    const { code } = await share(member.request, page.id)
    expect((await member.request('/api/spaces/s', json({ name: 's' }, 'DELETE'))).status).toBe(204)
    expect((await app.request(`/s/${code}`)).status).toBe(404)
    expect((await member.request('/api/deleted-spaces/s/restore', { method: 'POST' })).status).toBe(200)
    expect(store.getSpace('s')).toBeDefined()
    expect((await app.request(`/s/${code}`)).status).toBe(404)
    expect(await (await member.request(`/api/objects/${page.id}/share`)).json()).toBeNull()
  })

  it('ends when an agent trashes the page through the MCP', async () => {
    const { app, member, put } = setup()
    const page = put('page', { title: 'Agent trashed' })
    const { code } = await share(member.request, page.id)
    const client = new Client({ name: 'test', version: '1' })
    await client.connect(
      new StreamableHTTPClientTransport(new URL('http://vasta.test/mcp'), {
        fetch: async (url, init) => {
          const headers = new Headers(init?.headers)
          headers.set('authorization', `Bearer ${member.secret}`)
          return app.request(url.toString(), { ...init, headers })
        },
      })
    )
    const result = (await client.callTool({ name: 'trash_object', arguments: { id: page.id } })) as { isError?: boolean }
    expect(result.isError).toBeFalsy()
    expect((await app.request(`/s/${code}`)).status).toBe(404)
    await client.callTool({ name: 'restore_object', arguments: { id: page.id } })
    expect((await app.request(`/s/${code}`)).status).toBe(404)
  })

  it('ends when the page’s whole type goes to the trash', async () => {
    const { app, member, store, clock } = setup()
    store.putType(newType('s', { name: 'Book', pluralName: 'Books' }, 'book', clock.at))
    const page = store.putObject(newObject(store.getType('book')!, { title: 'Dune' }, 'dune', clock.at))
    const { code } = await share(member.request, page.id)
    expect((await member.request('/api/types/book', { method: 'DELETE' })).status).toBe(204)
    expect((await app.request(`/s/${code}`)).status).toBe(404)
    expect((await member.request('/api/types/book/restore', { method: 'POST' })).status).toBe(200)
    expect((await app.request(`/s/${code}`)).status).toBe(404)
  })

  it('ends when the page is made a template, and a template cannot be shared', async () => {
    const { app, member, put, store } = setup()
    const page = put('page', { title: 'Becomes a template' })
    const { code } = await share(member.request, page.id)
    const response = await member.request(`/api/objects/${page.id}`, json({ ...store.getObject(page.id)!, template: { kind: 'template', name: 'Plan' } }, 'PUT'))
    expect(response.status).toBe(200)
    expect(store.getObject(page.id)!.template).toBeDefined()
    expect((await app.request(`/s/${code}`)).status).toBe(404)
    expect((await member.request(`/api/objects/${page.id}/share`, json({ expiresInDays: null }, 'PUT'))).status).toBe(400)
  })

  it('ends when the page is purged', async () => {
    const { app, member, put, store } = setup()
    const page = put('page', { title: 'Purged' })
    const { code } = await share(member.request, page.id)
    store.purgeObject(page.id)
    expect((await app.request(`/s/${code}`)).status).toBe(404)
    expect(store.db.prepare('SELECT count(*) AS n FROM shares').get()).toEqual({ n: 0 })
  })
})
