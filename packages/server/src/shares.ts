// Public, read-only links to one object (docs/sharing.md). Any member of the object's space starts,
// changes or stops one; anyone with the link reads the object's title, cover, text and pictures
// (share-page.ts) at /s/<code>, until a member stops it, it expires, or the object goes to the
// trash (NodeStore.putObject deletes its link then). A new link always gets a new code.
import { randomBytes, randomUUID } from 'node:crypto'
import type { Id, ObjectRecord, Share } from '@vasta/core'
import type { NodeStore } from '@vasta/core/node'

/** How long a link may last, in days; null: until it is stopped. */
export type ShareExpiry = null | 7 | 30
export const SHARE_EXPIRIES: ShareExpiry[] = [null, 7, 30]

/** A code as the service makes them: 24 random bytes in base64url. */
const CODE = /^[A-Za-z0-9_-]{32}$/

export class ShareError extends Error {}
/** The link a change was meant for no longer works. */
export class ShareGone extends Error {}

const expiryDate = (at: string, days: ShareExpiry) => (days ? new Date(Date.parse(at) + days * 86_400_000).toISOString() : undefined)

export class ShareService {
  private readonly store: NodeStore
  private readonly now: () => string

  constructor(options: { store: NodeStore; now?: () => string }) {
    this.store = options.store
    this.now = options.now ?? (() => new Date().toISOString())
  }

  /** The object's link, while it has one. */
  get(objectId: Id): Share | undefined {
    return this.store.objectShare(objectId, this.now())
  }

  /** Start sharing an object with a new code; when it is shared already, its link as it is. */
  start(objectId: Id, userId: Id, expiresInDays: ShareExpiry): Share {
    const object = this.store.getObject(objectId)
    if (!object) throw new ShareError('not found')
    if (object.deletedAt || object.template) throw new ShareError('a page in the trash or a template cannot be shared')
    const existing = this.get(objectId)
    if (existing) return existing
    const at = this.now()
    const expiresAt = expiryDate(at, expiresInDays)
    const share: Share = {
      id: randomUUID(),
      code: randomBytes(24).toString('base64url'),
      objectId,
      spaceId: object.spaceId,
      createdBy: userId,
      createdAt: at,
      ...(expiresAt ? { expiresAt } : {}),
    }
    this.store.putShare(share)
    return share
  }

  /**
   * Change when the object's link with this code stops working (counted from now). When the object
   * no longer has that link (stopped, expired, trashed, or another one since), nothing changes and
   * no link is made: ShareGone.
   */
  setExpiry(objectId: Id, code: string, expiresInDays: ShareExpiry): Share {
    const existing = this.get(objectId)
    if (!existing || existing.code !== code) throw new ShareGone('this link is no longer shared')
    const expiresAt = expiryDate(this.now(), expiresInDays)
    this.store.setShareExpiry(existing.id, expiresAt)
    const { expiresAt: _old, ...rest } = existing
    return { ...rest, ...(expiresAt ? { expiresAt } : {}) }
  }

  /** Stop sharing an object: its link stops working for good. Whether it was shared. */
  stop(objectId: Id): boolean {
    const share = this.get(objectId)
    if (share) this.store.deleteShare(share.id)
    return !!share
  }

  /** A space's links, newest first. */
  list(spaceId: Id): Share[] {
    return this.store.listShares(spaceId, this.now())
  }

  /**
   * The link a code opens and its object, only while both are valid: the link exists and has not
   * expired, and the object is there, out of the trash, not a template, in a space not deleted.
   */
  resolve(code: string): { share: Share; object: ObjectRecord } | undefined {
    if (!CODE.test(code)) return undefined
    const share = this.store.findShare(code, this.now())
    if (!share) return undefined
    const object = this.store.getObject(share.objectId)
    if (!object || object.deletedAt || object.template || !this.store.getSpace(object.spaceId)) return undefined
    return { share, object }
  }
}

