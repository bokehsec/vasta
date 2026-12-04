import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createBuiltinTypes, type ObjectType } from '@vasta/core'

// Change events reach dispatch the same way from the server's stream and from the replica: hand
// them in through the replica's listener. Requests go to a stand-in for the server.
const { replicaChanges, replaceType } = vi.hoisted(() => ({ replicaChanges: [] as ((changes: unknown[]) => void)[], replaceType: vi.fn() }))
vi.mock('./replica.ts', () => ({
  useReplica: () => false,
  callStore: vi.fn(),
  syncNow: vi.fn(),
  pokeReplica: vi.fn(),
  onReplicaChanges: (listener: (changes: unknown[]) => void) => {
    replicaChanges.push(listener)
    return () => {}
  },
  onReplicaRefused: () => () => {},
}))
vi.mock('./state.ts', () => ({ cachedSummary: vi.fn(), notice: { value: null }, refreshCounts: vi.fn(), refreshSpaces: vi.fn(), replaceType, requestSummaries: vi.fn() }))
vi.mock('../router.ts', () => ({ router: { push: vi.fn() } }))
vi.mock('./platform.ts', () => ({ notifyDesktop: vi.fn() }))

import { api } from './api.ts'
import { connectEvents } from './events.ts'

const task = createBuiltinTypes('s', '2026-12-01T12:00:00.000Z').find((t) => t.system === 'task')!
const version = (name: string): ObjectType => ({ ...task, name })

/** The server's answers, each given when the test says so. */
const answers: { method: string; resolve: (type: ObjectType) => void }[] = []
const answer = async (method: string, type: ObjectType) => {
  const index = answers.findIndex((a) => a.method === method)
  answers.splice(index, 1)[0]!.resolve(type)
  await new Promise((resolve) => setTimeout(resolve))
}
const typeChanged = async () => {
  for (const listener of replicaChanges) listener([{ kind: 'type', id: task.id, spaceId: 's' }])
  await new Promise((resolve) => setTimeout(resolve))
}

beforeEach(() => {
  replaceType.mockClear()
  answers.length = 0
  vi.stubGlobal('fetch', (_url: string, init: RequestInit) =>
    new Promise<Response>((resolve) => answers.push({ method: init.method!, resolve: (type) => resolve(new Response(JSON.stringify(type), { headers: { 'content-type': 'application/json' } })) }))
  )
  connectEvents()
})

describe('a type changed on the server', () => {
  it('shows the stored type', async () => {
    await typeChanged()
    await answer('GET', version('Chore'))
    expect(replaceType).toHaveBeenCalledWith(version('Chore'))
  })

  it('does not bring back an older copy of a type this page saved meanwhile', async () => {
    // Another page's change: this page asks for the type, and saves its own edit before the answer.
    await typeChanged()
    const saving = api.saveType(version('Mine'))
    await answer('PUT', version('Mine'))
    await saving
    await answer('GET', version('Theirs'))
    expect(replaceType).not.toHaveBeenCalled()
    // The save's own event brings the stored type.
    await typeChanged()
    await answer('GET', version('Mine'))
    expect(replaceType).toHaveBeenCalledWith(version('Mine'))
  })

  it('leaves a type alone while this page is saving it', async () => {
    const saving = api.saveType(version('Mine'))
    await typeChanged()
    await answer('GET', version('Before'))
    expect(replaceType).not.toHaveBeenCalled()
    await answer('PUT', version('Mine'))
    await saving
  })
})
