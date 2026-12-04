import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createBuiltinTypes, type ObjectType, type SelectOption, type SelectPropertyDef } from '@vasta/core'

// Change events reach dispatch the same way from the server's stream and from the replica: hand
// them in through the replica's listener. Requests go to a stand-in for the server. The type shown
// on the page is `shown`, set by replaceType.
const { replicaChanges, replaceType, page } = vi.hoisted(() => {
  const page = { shown: undefined as ObjectType | undefined }
  return {
    page,
    replicaChanges: new Set<(changes: unknown[]) => void>(),
    replaceType: vi.fn((type: ObjectType) => void (page.shown = type)),
  }
})
vi.mock('./replica.ts', () => ({
  useReplica: () => false,
  callStore: vi.fn(),
  syncNow: vi.fn(),
  pokeReplica: vi.fn(),
  onReplicaChanges: (listener: (changes: unknown[]) => void) => {
    replicaChanges.add(listener)
    return () => replicaChanges.delete(listener)
  },
  onReplicaRefused: () => () => {},
}))
vi.mock('./state.ts', () => ({
  cachedSummary: vi.fn(),
  notice: { value: null },
  refreshCounts: vi.fn(),
  refreshSpaces: vi.fn(),
  replaceType,
  requestSummaries: vi.fn(),
  workspace: { space: null, spaces: [], types: [] },
  typesById: { get value() { return new Map(page.shown ? [[page.shown.id, page.shown]] : []) } },
}))
vi.mock('../router.ts', () => ({ router: { push: vi.fn() } }))
vi.mock('./platform.ts', () => ({ notifyDesktop: vi.fn() }))

import { api } from './api.ts'
import { addSelectOption } from './actions.ts'
import { connectEvents, disconnectEvents } from './events.ts'

const task = createBuiltinTypes('s', '2026-12-01T12:00:00.000Z').find((t) => t.system === 'task')!
const version = (name: string): ObjectType => ({ ...task, name })

/** The server's answers, each given when the test says so. */
const answers: { method: string; body?: ObjectType; resolve: (response: Response) => void }[] = []
const settle = () => new Promise((resolve) => setTimeout(resolve))
/** Past the wait before a type is fetched again. */
const later = () => new Promise((resolve) => setTimeout(resolve, 350))
const requests = (method: string) => answers.filter((a) => a.method === method)
const answer = async (method: string, type: ObjectType | number) => {
  const index = answers.findIndex((a) => a.method === method)
  expect(index, `a ${method} to answer`).toBeGreaterThanOrEqual(0)
  const response = typeof type === 'number' ? new Response(JSON.stringify({ error: 'No' }), { status: type }) : new Response(JSON.stringify(type), { headers: { 'content-type': 'application/json' } })
  answers.splice(index, 1)[0]!.resolve(response)
  await settle()
}
const typeChanged = async () => {
  for (const listener of replicaChanges) listener([{ kind: 'type', id: task.id, spaceId: 's' }])
  await settle()
}

beforeEach(() => {
  replaceType.mockClear()
  page.shown = undefined
  answers.length = 0
  vi.stubGlobal('fetch', (_url: string, init: RequestInit) =>
    new Promise<Response>((resolve) => answers.push({ method: init.method!, body: init.body ? JSON.parse(init.body as string) : undefined, resolve }))
  )
  connectEvents()
})

afterEach(() => disconnectEvents())

describe('a type changed on the server', () => {
  it('shows the stored type', async () => {
    await typeChanged()
    await answer('GET', version('Chore'))
    expect(replaceType).toHaveBeenCalledWith(version('Chore'))
  })

  it('does not bring back an older copy of a type this page saved meanwhile, and fetches it again', async () => {
    // Another page's change: this page asks for the type, and saves its own edit before the answer.
    await typeChanged()
    const saving = api.saveType(version('Mine'))
    await answer('PUT', version('Mine'))
    await saving
    await answer('GET', version('Theirs'))
    expect(replaceType).not.toHaveBeenCalled()
    await later()
    await answer('GET', version('Mine'))
    expect(replaceType).toHaveBeenCalledWith(version('Mine'))
  })

  it('fetches nothing while this page is saving the type, and the stored type once the save is answered', async () => {
    const saving = api.saveType(version('Mine'))
    await typeChanged()
    await later()
    expect(requests('GET')).toEqual([])
    await answer('PUT', version('Mine'))
    await saving
    await later()
    await answer('GET', version('Mine'))
    expect(replaceType).toHaveBeenLastCalledWith(version('Mine'))
  })

  it('shows a change made elsewhere while this page saved, after its save was stored', async () => {
    const saving = api.saveType(version('Mine'))
    // This page's save is stored (its event), then another device saves, before this page's answer.
    await typeChanged()
    await typeChanged()
    await answer('PUT', version('Mine'))
    await saving
    await later()
    expect(requests('GET')).toHaveLength(1)
    await answer('GET', version('Theirs'))
    expect(page.shown).toEqual(version('Theirs'))
    await later()
    expect(requests('GET')).toEqual([])
  })

  it('shows a change made elsewhere while a save of this page failed', async () => {
    const saving = api.saveType(version('Mine')).then(() => 'saved', () => 'failed')
    await typeChanged()
    await answer('PUT', 500)
    expect(await saving).toBe('failed')
    await later()
    await answer('GET', version('Theirs'))
    expect(page.shown).toEqual(version('Theirs'))
  })

  it('asks nothing while a save never answers, and stops when the session ends', async () => {
    void api.saveType(version('Mine')).catch(() => {})
    await typeChanged()
    await later()
    await later()
    expect(requests('GET')).toEqual([])
    disconnectEvents()
    await answer('PUT', version('Mine'))
    await later()
    expect(requests('GET')).toEqual([])
  })

  it('stops when the type is gone', async () => {
    await typeChanged()
    await answer('GET', 404)
    await later()
    expect(requests('GET')).toEqual([])
    expect(replaceType).not.toHaveBeenCalled()
  })

  it('keeps every select option added quickly while the saves answer slowly', async () => {
    const status = task.properties.find((p): p is SelectPropertyDef => p.kind === 'select')!
    page.shown = task
    const option = (name: string): SelectOption => ({ id: name, label: name, color: 'gray' })
    const adding = Promise.all(['A', 'B', 'C'].map((name) => addSelectOption(task, status.id, option(name))))
    await settle()
    // Each save is answered with the copy it sent, and its event comes before the answer; a
    // fetch is answered with the type stored at that moment.
    let stored = task
    while (requests('PUT').length || requests('GET').length) {
      const put = requests('PUT')[0]
      if (put) {
        stored = put.body!
        await typeChanged()
        await answer('PUT', stored)
      }
      while (requests('GET').length) await answer('GET', stored)
      await later()
    }
    await adding
    const names = (type: ObjectType | undefined) => (type?.properties.find((p) => p.id === status.id) as SelectPropertyDef).options.map((o) => o.label)
    expect(names(stored)).toEqual([...status.options.map((o) => o.label), 'A', 'B', 'C'])
    expect(names(page.shown)).toEqual(names(stored))
  })
})
