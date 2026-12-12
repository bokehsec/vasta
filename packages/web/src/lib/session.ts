// Who is logged in. The server keeps the session in an HttpOnly cookie; the app only learns the
// user from /api/auth/me and shows the login screen when there is none.
import { reactive } from 'vue'
import type { User } from '@vasta/core'
import { authApi, setUnauthorizedHandler } from './api.ts'
import { connectEvents, disconnectEvents } from './events.ts'
import { t } from './i18n.ts'
import { forgetNotifyToken, provideNotifyToken } from './platform.ts'
import { replicaRefusedByServer, startReplica, stopReplica } from './replica.ts'
import { people } from './people.ts'
import { startPreferences, stopPreferences } from './preferences.ts'
import { loadWorkspace, resetWorkspace } from './state.ts'

export const session = reactive({
  user: null as User | null,
  /** False until the first /api/auth/me answered. */
  checked: false,
  /** No account exists on the server yet. */
  noUsers: false,
  error: '',
})

/** Whether the server lets apps use their local replica (see authApi.me). */
let replicaAllowed = true

/** Who last used this browser: kept so that another person signing in here (single sign-on over the last one's session) finds nothing of theirs. */
const LAST_USER_KEY = 'vasta.lastUser'
function lastUser(set?: string | null): string | null {
  try {
    if (set === null) localStorage.removeItem(LAST_USER_KEY)
    else if (set !== undefined) localStorage.setItem(LAST_USER_KEY, set)
    else return localStorage.getItem(LAST_USER_KEY)
  } catch {}
  return null
}

async function start(user: User) {
  // Logging out clears what the last person left behind; signing in as someone else without it has to as well.
  const previous = lastUser()
  if (previous && previous !== user.id) await stop()
  lastUser(user.id)
  session.user = user
  people.me = user.id
  startPreferences(user)
  // The local replica answers the app when it can run here; otherwise the server does.
  if (replicaAllowed) await startReplica(user.id)
  else replicaRefusedByServer()
  await loadWorkspace()
  connectEvents()
  void provideNotifyToken()
}

// The desktop app forgets its notification token when the server refuses it: make another.
if (typeof window !== 'undefined') window.addEventListener('vasta:desktop', () => session.user && void provideNotifyToken())

/** Offline copies of the user's data kept by the service worker (public/sw.js). */
async function forgetOfflineData() {
  try {
    await Promise.all(['vasta-api', 'vasta-media'].map((name) => caches.delete(name)))
  } catch {}
}

/** Forgets the person: what they left in this browser goes (the returned promise ends when it has). */
function stop(): Promise<void> {
  lastUser(null)
  session.user = null
  stopPreferences()
  Object.assign(people, { me: '', list: [], known: {} })
  forgetNotifyToken()
  const gone = Promise.all([forgetOfflineData(), stopReplica({ wipe: true })])
  disconnectEvents()
  resetWorkspace()
  return gone.then(() => {})
}

export async function checkSession() {
  setUnauthorizedHandler(() => void stop())
  try {
    const { user, noUsers, replica } = await authApi.me()
    session.noUsers = !!noUsers
    replicaAllowed = replica
    if (user) await start(user)
  } catch (error) {
    session.error = t('errors.cannotReachServer', { message: (error as Error).message })
  } finally {
    session.checked = true
  }
}

export async function logIn(username: string, password: string) {
  await afterLogin(await authApi.login(username, password))
}

/** Create the server's first account and log into it. */
export async function setUp(data: { code: string; username: string; name: string; password: string }) {
  await afterLogin(await authApi.setup({ ...data, timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone }))
  session.noUsers = false
}

/** Make an account with an invite link's code and log into it. */
export async function join(data: { code: string; username: string; name: string; password: string }) {
  await afterLogin(await authApi.join({ ...data, timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone }))
}

async function afterLogin(user: User) {
  // Ask who is logged in once: the service worker keeps that answer, and the next start needs it
  // offline (otherwise the app only starts offline after one start online).
  await authApi
    .me()
    .then(({ replica }) => (replicaAllowed = replica))
    .catch(() => {})
  await start(user)
}

export async function logOut() {
  await authApi.logout().catch(() => {})
  void stop()
}
