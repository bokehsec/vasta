# Public links

A member of a space can give one page a public, read-only link. Anyone with the link reads the
page in a browser, without an account; nobody else on the server learns anything from it. Code:
[`packages/server/src/shares.ts`](../packages/server/src/shares.ts) (the links) and
[`packages/server/src/share-page.ts`](../packages/server/src/share-page.ts) (the page).

## In the app

- **A page's ⋯ menu › Share publicly…** opens the dialog: a switch turns the link on (it never
  expires) and off. While it is on: the full link, **Copy link**, **Open shared page**, when the link
  stops working (**Never**, **In 7 days**, **In 30 days**, counted from when it is chosen) and
  **Stop sharing**. The menu row says **On** while a link is live, and the page's top bar shows a
  **Shared** mark that opens the same dialog (also in the side pane and the window over a page).
- **Settings › Shared pages** lists the current space's links: the page, who shared it and when,
  when it stops working, **Copy link** and **Stop sharing**.

Sharing needs a connection to the server: the links live there, not in the app's local copy.

## What readers see, and what they don't

| Shown | Never shown |
|-------|-------------|
| The title (a daily note's day; "Untitled" when empty), its cover when it is a stored picture, its text (Notes), the pictures in it, an Image's own picture | Properties, tags, comments, what links here, activity, other rich-text fields |
| Who shared it and when the page last changed | Other pages: a mention is its title as plain text, an embedded page a card with its title, neither clickable |

The link is **live**: it shows the page as it is now, later edits included. Embedded lists
(queries), whiteboards and widgets are replaced by a short note that they are not shown. Links in
the text open only when they go to `http:`, `https:` or `mailto:` addresses; others are plain text.
Covers from other sites are left out, so a reader's browser calls nothing but Vasta. Pictures are
shared as the original files, including any location saved in them (the dialog says so too).

## Who, and how long

- **Any member** of the page's space starts, changes or stops its link, and sees all of the
  space's links. One link per page.
- Links belong to the space, not to who made them: a link made by a member who later leaves the
  space stays live until another member stops it (Settings › Shared pages).
- A link works until it is **stopped**, it **expires**, or the page goes **to the trash**, by any
  path (the app, an agent, a device syncing, its whole type or its whole space going to the
  trash), is made a template or is deleted for good. Each ends it for good: restoring the page
  (or its type or space) does not bring the link back, and sharing again makes a **new link**;
  the old one stays dead.
- Templates and pages in the trash cannot be shared.

## How it works

The `shares` table on the server (not synced): `code` (24 random bytes, base64url), `object_id`
(one per object), `space_id`, `created_by`, `created_at`, `expires_at` (empty: never). Expired
rows are deleted when they are read or listed. Trashing an object (or making it a template)
deletes its row in the store's `putObject`, the one place every write of an object passes
through; `purgeObject` and `setSpaceDeleted` delete them too.

Public routes (no login):

- `GET /s/<code>`: the page, as HTML without JavaScript. Every link that does not work
  (unknown, expired, stopped, in the trash) gets the same `404` page, "This page is no longer
  shared.", so they cannot be told apart.
- `GET /s/<code>/media/<key>`: a picture that page shows (its cover, its own picture, pictures
  of Image objects of the same space embedded in its text), and only pictures (not SVG). Any
  other file answers `404`.

Both answer with `X-Robots-Tag: noindex, nofollow`, `Referrer-Policy: no-referrer`,
`X-Content-Type-Options: nosniff` and `Cache-Control: no-store`; the page also with
`Content-Security-Policy: default-src 'none'; img-src 'self'; style-src 'unsafe-inline';
base-uri 'none'; form-action 'none'; frame-ancestors 'none'`. A `HEAD` answers the same headers
without opening the file for longer than it takes to ask. Codes are 192 random bits, so they are
not worth guessing: wrong ones simply get the `404`.

Members' API (session or `api` token; `404` outside the caller's spaces):
`GET|PUT|DELETE /api/objects/:id/share` and `GET /api/shares?space=<id>` (the space's links with
the page's title and who shared it). PUT needs `expiresInDays`, exactly `null`, `7` or `30`
(anything else is `400`):

- without `code`, it starts a link; when the page has one already, that one comes back unchanged;
- with the link's `code`, it only changes when that link stops working. When the page no longer
  has that link (stopped, expired, trashed, or another one since), it answers `409`
  `{ "error": "this link is no longer shared" }` and makes none, so a dialog left open elsewhere
  never brings a stopped link back.

## Reaching it from outside

The link is the server's own address followed by `/s/<code>`. Readers only ever need `/s/` to
reach the server: a reverse proxy may let `/s/` through from the internet and keep everything else
(the app, `/api`, `/media`) private. Such a proxy must normalise the path before it matches it:
a request like `/s/%2e%2e/api/health` must not reach `/api`. Login still guards `/api` either way.
Nothing in Vasta opens the server to the internet by itself.
