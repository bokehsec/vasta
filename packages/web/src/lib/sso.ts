// Sign-in through an identity provider (docs/accounts.md): what the server says about it, shared by
// the login screen and Settings. Null until asked, and when the server cannot be reached.
import { ref } from 'vue'
import { authApi, type OidcStatus } from './api.ts'

export const sso = ref<OidcStatus | null>(null)

/** Ask the server (again). */
export async function loadSso(): Promise<void> {
  sso.value = await authApi.oidcStatus().catch(() => null)
}

/** Remove a result flag the server put in the address (?name=value), so a reload doesn't show it again. */
export function takeFlag(name: string): string | null {
  const params = new URLSearchParams(location.search)
  const value = params.get(name)
  if (value === null) return null
  params.delete(name)
  history.replaceState(history.state, '', `${location.pathname}${params.size ? `?${params}` : ''}${location.hash}`)
  return value
}
