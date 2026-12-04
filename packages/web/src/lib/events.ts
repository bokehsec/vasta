// Live changes, e.g. items captured from Telegram while the app is open. Without a replica they
// come from the server (Server-Sent Events); with one, the server's events only tell the replica
// to pull, and the changes come from the replica once they are in it (also those made on this
// device). Keeps the summary cache and type counts fresh; pages subscribe for their object. A
// change the server refused is told once in a toast (Settings › This device lists them).
import type { Id, IsoDateTime } from '@vasta/core'
import { api, typeSaveMark } from './api.ts'
import { router } from '../router.ts'
import { notifyDesktop, type DesktopNotification } from './platform.ts'
import { onReplicaChanges, onReplicaRefused, pokeReplica, useReplica } from './replica.ts'
import { cachedSummary, notice, refreshCounts, refreshSpaces, replaceType, requestSummaries } from './state.ts'

// The server only sends events of the spaces the user is a member of.
export type ChangeEvent =
  | { kind: 'object'; id: Id; spaceId: Id; typeId: Id; updatedAt: IsoDateTime }
  /** A subscribed calendar synced or changed. */
  | { kind: 'calendar'; sourceId: Id; spaceId: Id }
  /** A type's definition changed on the server. */
  | { kind: 'type'; id: Id; spaceId: Id }
  /** A space or its sidebar changed, or a space was joined or dropped. */
  | { kind: 'space'; id: Id; spaceId?: Id }

const listeners = new Set<(event: ChangeEvent) => void>()
let source: EventSource | undefined
let countsTimer: ReturnType<typeof setTimeout> | undefined

let stopReplicaChanges: (() => void) | undefined
let stopRefused: (() => void) | undefined

/** A type to fetch from the server again; `again` when another change came during the fetch. */
type TypeRefresh = { again: boolean; timer?: ReturnType<typeof setTimeout> }
const typeRefreshes = new Map<Id, TypeRefresh>()

/** Shows the stored type once no save of it from this page is under way (also this page's own saves). */
function refreshType(id: Id) {
  const pending = typeRefreshes.get(id)
  if (pending) pending.again = true
  else void fetchType(id, { again: false })
}

async function fetchType(id: Id, refresh: TypeRefresh) {
  typeRefreshes.set(id, refresh)
  // A copy fetched while this page saves the type, or once it sent or got back another save, may
  // be older than the one shown: fetch it again later. Nothing is asked while a save is under way.
  refresh.again = false
  const mark = typeSaveMark(id)
  const type = mark === undefined ? undefined : await api.type(id).catch(() => null)
  if (typeRefreshes.get(id) !== refresh) return // disconnected
  const current = type && typeSaveMark(id) === mark
  if (current) replaceType(type)
  // Gone, or the server can't be reached: the next change or load brings it.
  if (type === null || (current && !refresh.again)) typeRefreshes.delete(id)
  else refresh.timer = setTimeout(() => void fetchType(id, refresh), 300)
}

function dispatch(event: ChangeEvent) {
  if (event.kind === 'object') {
    const cached = cachedSummary(event.id)
    if (cached && cached.updatedAt < event.updatedAt) requestSummaries([event.id], true)
    clearTimeout(countsTimer)
    countsTimer = setTimeout(() => void refreshCounts(), 500)
  } else if (event.kind === 'type') {
    refreshType(event.id)
  } else if (event.kind === 'space') {
    void refreshSpaces()
  }
  for (const listener of listeners) listener(event)
}

export function connectEvents() {
  stopReplicaChanges ??= onReplicaChanges((changes) => {
    for (const change of changes) dispatch(change as ChangeEvent)
  })
  stopRefused ??= onReplicaRefused((changes) => {
    const [first] = changes
    notice.value = {
      message: changes.length === 1 && first?.title ? `The server did not take a change to “${first.title}”.` : `The server did not take ${changes.length === 1 ? 'a change' : `${changes.length} changes`}.`,
      action: { label: 'Details', run: () => router.push('/settings') },
    }
  })
  if (source || typeof EventSource === 'undefined') return
  // The desktop app 0.1.10 shows the user's reminders that this page hears as system
  // notifications; later ones hear them on their own (provideNotifyToken).
  const notifies = !!window.__VASTA_DESKTOP__?.notify && !window.__VASTA_DESKTOP__.notifyStream
  source = new EventSource(notifies ? '/api/events?desktop=1' : '/api/events')
  if (notifies) source.addEventListener('notify', (message) => void notifyDesktop(JSON.parse((message as MessageEvent<string>).data) as DesktopNotification))
  source.addEventListener('change', (message) => {
    if (useReplica()) return
    dispatch(JSON.parse((message as MessageEvent<string>).data) as ChangeEvent)
  })
  source.addEventListener('rev', () => pokeReplica())
}

export function disconnectEvents() {
  source?.close()
  source = undefined
  stopReplicaChanges?.()
  stopReplicaChanges = undefined
  stopRefused?.()
  stopRefused = undefined
  for (const refresh of typeRefreshes.values()) clearTimeout(refresh.timer)
  typeRefreshes.clear()
}

export function onChange(listener: (event: ChangeEvent) => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}
