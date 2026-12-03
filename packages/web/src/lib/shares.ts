// Public links to pages (docs/sharing.md): anyone with the link reads a page's title, cover, text and
// pictures at <server>/s/<code>, without an account. Only the server knows them (they are not part
// of the replica), so a page asks when it opens. Each object's link is kept here by id, so the
// page's ⋯ menu, its "Shared" mark, the dialog and Settings › Shared pages agree after a change.
import { reactive } from 'vue'
import type { Id } from '@vasta/core'
import { NetworkError, api, serverApi, type PublicShare, type SpaceShare } from './api.ts'
import { formatLocale, t } from './i18n.ts'
import { copyText } from './open.ts'
import { lastError, notice } from './state.ts'

export type ShareExpiry = null | 7 | 30
export const SHARE_EXPIRIES: ShareExpiry[] = [null, 7, 30]

/** By object id: its link, or null when it has none. Missing while not asked yet (or the server could not say). */
export const shares = reactive(new Map<Id, PublicShare | null>())

/** The expiry last chosen for a link on this device: the server keeps only the date. */
const chosen = new Map<string, ShareExpiry>()

/** Ask the server about an object's link. Quiet when it cannot answer (offline): the page shows no mark. */
export async function loadShare(objectId: Id): Promise<void> {
  try {
    shares.set(objectId, await serverApi.share(objectId))
  } catch {
    // Unknown stays unknown.
  }
}

/** Start sharing (an existing link comes back as it is). Throws when the server cannot be reached. */
export async function startShare(objectId: Id): Promise<PublicShare> {
  const share = await api.startShare(objectId, null)
  shares.set(objectId, share)
  return share
}

/**
 * Change when the link with `code` stops working. When the server no longer has that link (someone
 * stopped it meanwhile, or the page went to the trash), it makes none: the page's link is asked
 * again, so what shows is what is live. Throws when the server cannot be reached.
 */
export async function changeExpiry(objectId: Id, code: string, expiresInDays: ShareExpiry): Promise<void> {
  try {
    const share = await api.startShare(objectId, expiresInDays, code)
    chosen.set(share.code, expiresInDays)
    shares.set(objectId, share)
  } catch (error) {
    if (error instanceof NetworkError) throw error
    await loadShare(objectId)
    if (shares.get(objectId)?.code === code) throw error
  }
}

/** Stop sharing: the link stops working for good. */
export async function stopShare(objectId: Id): Promise<void> {
  await serverApi.stopShare(objectId)
  shares.set(objectId, null)
}

/** The links of a space (Settings › Shared pages); each one's page learns it too. */
export async function spaceShares(spaceId: Id): Promise<SpaceShare[]> {
  const list = await serverApi.spaceShares(spaceId)
  for (const share of list) shares.set(share.objectId, share)
  return list
}

/**
 * Which expiry a link has: the one chosen here, else read from how far its date is (a 30-day link
 * with a week or less left reads as 7 days).
 */
export function expiryOf(share: PublicShare): ShareExpiry {
  if (!share.expiresAt) return null
  if (chosen.has(share.code)) return chosen.get(share.code)!
  return Date.parse(share.expiresAt) - Date.now() > 7 * 86_400_000 ? 30 : 7
}

/**
 * The link's address: the server's own (the browser's address; the desktop app's window shows the
 * server's web app, so its address too), never a vasta:// link, which only Vasta opens.
 */
export const shareLink = (code: string) => `${location.origin}/s/${code}`

/** "3 Dec 2026", in the owner's regional formats. */
export const shareDate = (iso: string) => new Intl.DateTimeFormat(formatLocale.value, { day: 'numeric', month: 'short', year: 'numeric' }).format(new Date(iso))

/** Put a link on the clipboard, else show it to copy by hand. */
export async function copyShareLink(code: string) {
  const link = shareLink(code)
  if (await copyText(link)) {
    notice.value = { message: t('share.copied') }
    return
  }
  try {
    window.prompt(t('share.copyByHand'), link)
  } catch {
    lastError.value = link
  }
}
