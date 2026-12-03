// The page a public link shows (docs/sharing.md, shares.ts): an object's title, cover, rich text and
// pictures as one HTML document, without JavaScript, for anyone with the link. Properties,
// comments, backlinks, activity and tags are never in it. Other objects appear by title only and
// cannot be opened: mentions as plain text, embeds as a quiet card (pictures of Image objects of
// the same space excepted). Every piece of text and every attribute is escaped; nothing of the
// document is written as HTML.
import { BODY_PROPERTY_ID, type ColorName, type DocMark, type DocNode, type Icon, type Id, type ObjectRecord, type ObjectType } from '@vasta/core'
import { phosphorSvg } from './icons.ts'

/** Pictures a shared page may show (by the file's extension). Never SVG: it can carry script. */
export const SHARED_IMAGE = /\.(png|jpe?g|gif|webp|heic)$/i

export const NOT_SHARED = 'This page is no longer shared.'

export interface SharePageInput {
  object: ObjectRecord
  type?: ObjectType
  /** The name of who started sharing it. */
  sharedBy: string
  /** The link's code: pictures are served under /s/<code>/media/. */
  code: string
  /** The sharer's, for the date the page was last changed. */
  timeZone?: string
  /** Other objects the text mentions or embeds; only those of the same space, out of the trash, are used. */
  lookup?: (id: Id) => { object: ObjectRecord; type?: ObjectType } | undefined
}

const ESCAPES: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }
/** Text and attribute values, safe inside HTML. */
export const escapeHtml = (text: string) => text.replace(/[&<>"']/g, (c) => ESCAPES[c]!)

/** The title a page shows, as the export names it: a daily note's day, else its title, else "Untitled". */
export function shareTitle(object: ObjectRecord, type?: ObjectType): string {
  const title = type?.system === 'daily-note' && object.date ? object.date.start.slice(0, 10) : object.title.trim()
  return title || 'Untitled'
}

/** A link's address when it is one a reader may follow (http, https, mailto); otherwise undefined. */
function safeHref(href: unknown): string | undefined {
  if (typeof href !== 'string') return undefined
  try {
    const url = new URL(href.trim())
    return ['http:', 'https:', 'mailto:'].includes(url.protocol) ? url.href : undefined
  } catch {
    return undefined
  }
}

const COLORS = new Set<ColorName>(['gray', 'red', 'orange', 'amber', 'yellow', 'lime', 'green', 'emerald', 'teal', 'cyan', 'sky', 'blue', 'indigo', 'violet', 'purple', 'fuchsia', 'pink', 'rose'])
const colorOf = (value: unknown): ColorName | undefined => (COLORS.has(value as ColorName) ? (value as ColorName) : undefined)
const positive = (value: unknown) => (typeof value === 'number' && Number.isFinite(value) && value > 0 ? Math.round(value) : undefined)

/** A dashed box saying what the shared view leaves out. */
const leftOut = (text: string) => `<div class="left-out">${escapeHtml(text)}</div>`

/**
 * Draws a shared object. `mediaKeys` collects the files its page shows: the media route serves
 * only those, so both always agree.
 */
class Renderer {
  readonly mediaKeys = new Set<string>()
  private readonly input: SharePageInput

  constructor(input: SharePageInput) {
    this.input = input
  }

  /** Another object, when the page may name it: in the same space, out of the trash, not a template. */
  private visible(id: unknown) {
    if (typeof id !== 'string' || !id) return undefined
    const found = this.input.lookup?.(id)
    if (!found || found.object.spaceId !== this.input.object.spaceId || found.object.deletedAt || found.object.template) return undefined
    return found
  }

  /** A picture of the page: its address under the link, the file now allowed. */
  image(key: string | undefined, size?: { width?: number; height?: number }): string {
    if (!key || !SHARED_IMAGE.test(key)) return ''
    this.mediaKeys.add(key)
    const width = positive(size?.width)
    const height = positive(size?.height)
    return `<img src="/s/${encodeURIComponent(this.input.code)}/media/${encodeURIComponent(key)}" alt=""${width && height ? ` width="${width}" height="${height}"` : ''}>`
  }

  cover(): string {
    const key = /^\/media\/([^/?#]+)$/.exec(this.input.object.coverUrl ?? '')?.[1]
    if (!key) return ''
    let decoded: string
    try {
      decoded = decodeURIComponent(key)
    } catch {
      return ''
    }
    const img = this.image(decoded)
    return img ? `<div class="cover">${img}</div>` : ''
  }

  /** The object's own picture, when it is an Image. */
  ownImage(): string {
    const { object, type } = this.input
    if (type?.system !== 'image') return ''
    const img = this.image(object.media?.file?.key, object.media)
    return img ? `<figure class="picture">${img}</figure>` : ''
  }

  doc(): string {
    return this.blocks(this.input.object.content[BODY_PROPERTY_ID]?.content)
  }

  private blocks(nodes: DocNode[] | undefined): string {
    return (nodes ?? []).map((node) => this.block(node)).join('')
  }

  private block(node: DocNode): string {
    switch (node.type) {
      case 'paragraph':
        return `<p>${this.inline(node.content)}</p>`
      case 'heading': {
        // The page's title is the h1.
        const level = Math.min(Math.max(Number(node.attrs?.level) || 1, 1), 4) + 1
        return `<h${level}>${this.inline(node.content)}</h${level}>`
      }
      case 'bulletList':
        return `<ul>${this.blocks(node.content)}</ul>`
      case 'orderedList': {
        const start = Number(node.attrs?.start)
        return `<ol${Number.isInteger(start) && start !== 1 ? ` start="${start}"` : ''}>${this.blocks(node.content)}</ol>`
      }
      case 'listItem':
        return `<li>${this.blocks(node.content)}</li>`
      case 'taskList':
        return `<ul class="tasks">${this.blocks(node.content)}</ul>`
      case 'taskItem': {
        const done = node.attrs?.checked === true
        return `<li class="task${done ? ' done' : ''}"><span class="box">${done ? '☑' : '☐'}</span><div>${this.blocks(node.content)}</div></li>`
      }
      case 'blockquote':
        return `<blockquote>${this.blocks(node.content)}</blockquote>`
      case 'callout': {
        const icon = this.icon(node.attrs?.icon)
        return `<div class="callout">${icon ? `<span class="callout-icon">${icon}</span>` : ''}<div class="callout-body">${this.blocks(node.content)}</div></div>`
      }
      case 'codeBlock':
        // Mermaid diagrams stay as their code.
        return `<pre><code>${escapeHtml((node.content ?? []).map((t) => t.text ?? '').join(''))}</code></pre>`
      case 'horizontalRule':
        return '<hr>'
      case 'details': {
        const summary = node.content?.find((child) => child.type === 'detailsSummary')
        const content = node.content?.find((child) => child.type === 'detailsContent')
        return `<details${node.attrs?.open === true ? ' open' : ''}><summary>${this.inline(summary?.content)}</summary>${this.blocks(content?.content)}</details>`
      }
      case 'group': {
        const color = colorOf(node.attrs?.color)
        return `<div class="group${color ? ` tint-${color}` : ''}">${this.blocks(node.content)}</div>`
      }
      case 'columns':
        return `<div class="columns">${this.blocks(node.content)}</div>`
      case 'column': {
        const width = typeof node.attrs?.width === 'number' && Number.isFinite(node.attrs.width) && node.attrs.width > 0 ? node.attrs.width : 1
        return `<div class="column" style="flex: ${width} 1 0">${this.blocks(node.content)}</div>`
      }
      case 'table':
        return `<div class="table"><table><tbody>${this.blocks(node.content)}</tbody></table></div>`
      case 'tableRow':
        return `<tr>${this.blocks(node.content)}</tr>`
      case 'tableHeader':
      case 'tableCell': {
        const tag = node.type === 'tableHeader' ? 'th' : 'td'
        const span = (name: string) => {
          const value = positive(node.attrs?.[name])
          return value && value > 1 ? ` ${name}="${value}"` : ''
        }
        return `<${tag}${span('colspan')}${span('rowspan')}>${this.blocks(node.content)}</${tag}>`
      }
      case 'objectEmbed':
        return this.embed(node)
      case 'widget':
        return leftOut('A widget isn’t shown in the shared view.')
      case 'unsupported':
      case 'templateIf':
      case 'templateBranch':
        return ''
      default:
        // An unknown container still shows what it holds.
        return node.content?.length ? this.blocks(node.content) : ''
    }
  }

  private embed(node: DocNode): string {
    const found = this.visible(node.attrs?.objectId)
    if (!found) return ''
    const system = found.type?.system
    // One block of another page (display "block") shows only that page's title: its text is not shared.
    if (system === 'image' && !node.attrs?.blockId) {
      const img = this.image(found.object.media?.file?.key, found.object.media)
      if (img) return `<figure class="picture">${img}</figure>`
    }
    if (system === 'query') return leftOut('A list from Vasta isn’t shown in the shared view.')
    if (system === 'whiteboard') return leftOut('A whiteboard isn’t shown in the shared view.')
    return `<div class="card">${escapeHtml(shareTitle(found.object, found.type))}</div>`
  }

  private icon(value: unknown): string {
    const icon = value as Icon | null | undefined
    if (icon?.kind === 'emoji' && typeof icon.value === 'string') return escapeHtml(icon.value)
    // The app's callouts show an "info" icon when they have none of their own.
    return phosphorSvg(icon?.kind === 'icon' && typeof icon.value === 'string' ? icon.value : 'ph:info', 18) ?? ''
  }

  private inline(nodes: DocNode[] | undefined): string {
    let out = ''
    for (const node of nodes ?? []) {
      if (node.type === 'text') out += this.text(node.text ?? '', node.marks ?? [])
      else if (node.type === 'hardBreak') out += '<br>'
      else if (node.type === 'mention') {
        // Only the title, never a link: sharing a page never shares another. A mention of an
        // object the page may not name keeps the label it was written with.
        const found = this.visible(node.attrs?.objectId)
        const title = found ? shareTitle(found.object, found.type) : typeof node.attrs?.label === 'string' ? node.attrs.label : ''
        if (title) out += `<span class="mention">${escapeHtml(title)}</span>`
      } else if (node.type === 'templatePlaceholder') continue
      else if (node.content?.length) out += this.inline(node.content)
    }
    return out
  }

  private text(text: string, marks: DocMark[]): string {
    let html = escapeHtml(text)
    const has = (type: string) => marks.some((mark) => (mark.type as string) === type)
    if (has('code')) html = `<code>${html}</code>`
    if (has('bold')) html = `<strong>${html}</strong>`
    if (has('italic')) html = `<em>${html}</em>`
    if (has('underline')) html = `<u>${html}</u>`
    if (has('strike')) html = `<s>${html}</s>`
    const highlight = marks.find((mark) => mark.type === 'highlight')
    if (highlight) html = `<mark class="tint-${colorOf(highlight.attrs?.color) ?? 'yellow'}">${html}</mark>`
    const link = marks.find((mark) => mark.type === 'link')
    const href = link ? safeHref(link.attrs?.href) : undefined
    if (href) html = `<a href="${escapeHtml(href)}" target="_blank" rel="noopener noreferrer nofollow">${html}</a>`
    return html
  }
}

/** The files the shared page of an object shows (its picture, cover, pictures embedded in its text). */
export function shareMediaKeys(input: SharePageInput): Set<string> {
  const renderer = new Renderer(input)
  renderer.cover()
  renderer.ownImage()
  renderer.doc()
  return renderer.mediaKeys
}

/** "3 Dec 2026" in a time zone (the server's when it is missing or unknown). */
function shortDate(at: string, timeZone?: string): string {
  const options: Intl.DateTimeFormatOptions = { day: 'numeric', month: 'short', year: 'numeric' }
  try {
    return new Intl.DateTimeFormat('en-GB', { ...options, ...(timeZone ? { timeZone } : {}) }).format(new Date(at))
  } catch {
    return new Intl.DateTimeFormat('en-GB', options).format(new Date(at))
  }
}

/** The whole page a public link shows. */
export function sharePageHtml(input: SharePageInput): string {
  const renderer = new Renderer(input)
  const title = shareTitle(input.object, input.type)
  const meta = `Shared by ${input.sharedBy || 'a member'} · updated ${shortDate(input.object.updatedAt, input.timeZone)}`
  const body = `<main class="sheet">${renderer.cover()}<article class="page">${renderer.ownImage()}<h1>${escapeHtml(title)}</h1><p class="meta">${escapeHtml(meta)}</p><div class="doc">${renderer.doc()}</div></article></main>`
  return shell(title, body)
}

/** The page for every link that does not work (unknown, expired, stopped, in the trash): always the same. */
export function notSharedHtml(text = NOT_SHARED): string {
  return shell('Vasta', `<main class="sheet"><article class="page gone"><p>${escapeHtml(text)}</p></article></main>`)
}

function shell(title: string, body: string): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex,nofollow">
<meta name="referrer" content="no-referrer">
<title>${escapeHtml(title)}</title>
<style>${STYLE}</style>
</head>
<body>
${body}
<footer>Shared from Vasta · read-only</footer>
</body>
</html>
`
}

/** Highlight and group colors: the palette's hue at a soft strength. */
const TINTS: Record<ColorName, string> = {
  gray: '#9ca3af', red: '#ef4444', orange: '#f97316', amber: '#f59e0b', yellow: '#eab308', lime: '#84cc16', green: '#22c55e',
  emerald: '#10b981', teal: '#14b8a6', cyan: '#06b6d4', sky: '#0ea5e9', blue: '#3b82f6', indigo: '#6366f1', violet: '#8b5cf6',
  purple: '#a855f7', fuchsia: '#d946ef', pink: '#ec4899', rose: '#f43f5e',
}

// Vasta's tokens (packages/web/src/style.css), light and dark.
const STYLE = `
:root { --canvas: #f7f6f3; --surface: #fff; --line: #e8e6e1; --ink: #1f1e1c; --soft: #5f5c57; --faint: #6f6b64; --accent: #2f6fea; --hover: #efede8; color-scheme: light dark; }
@media (prefers-color-scheme: dark) {
  :root { --canvas: #16181b; --surface: #1d2024; --line: #2e3237; --ink: #e9e7e3; --soft: #b1ada6; --faint: #97938c; --accent: #6b9bff; --hover: #292d32; }
}
* { box-sizing: border-box; }
html { -webkit-text-size-adjust: 100%; }
body { margin: 0; background: var(--canvas); color: var(--ink); font: 16px/1.6 ui-sans-serif, -apple-system, BlinkMacSystemFont, 'Segoe UI', Inter, Roboto, sans-serif; overflow-wrap: break-word; }
.sheet { max-width: 680px; margin: 40px auto 0; background: var(--surface); border: 1px solid var(--line); border-radius: 14px; overflow: hidden; }
.page { padding: 36px 44px 44px; }
.gone { color: var(--soft); text-align: center; padding: 56px 24px; }
.cover img { display: block; width: 100%; height: 220px; object-fit: cover; }
h1 { font-size: 1.8rem; line-height: 1.2; font-weight: 700; letter-spacing: -0.01em; margin: 0 0 6px; }
.meta { color: var(--faint); font-size: 0.875rem; margin: 0 0 24px; }
footer { text-align: center; color: var(--faint); font-size: 0.8125rem; padding: 20px 16px 40px; }
.doc > :first-child { margin-top: 0; }
p { margin: 0.4em 0; min-height: 1.6em; }
h2, h3, h4, h5 { line-height: 1.3; margin: 1.4em 0 0.4em; }
h2 { font-size: 1.45rem; } h3 { font-size: 1.2rem; } h4 { font-size: 1.05rem; } h5 { font-size: 1rem; }
a { color: var(--accent); }
ul, ol { padding-left: 1.5em; margin: 0.4em 0; }
li > p { margin: 0.15em 0; }
ul.tasks { list-style: none; padding-left: 0.2em; }
.task { display: flex; gap: 0.5em; }
.task .box { flex: none; width: 1.2em; color: var(--soft); }
.task > div { flex: 1; min-width: 0; }
.task.done > div { color: var(--faint); text-decoration: line-through; }
blockquote { margin: 0.6em 0; padding-left: 1em; border-left: 3px solid var(--line); color: var(--soft); }
.callout { display: flex; gap: 10px; margin: 0.8em 0; padding: 12px 14px; border-radius: 10px; background: var(--hover); }
.callout-icon { flex: none; line-height: 1.6; color: var(--soft); }
.callout-icon svg { vertical-align: -3px; }
.callout-body { flex: 1; min-width: 0; }
.callout-body > :first-child { margin-top: 0; } .callout-body > :last-child { margin-bottom: 0; }
code { font: 0.875em ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; background: var(--hover); border-radius: 4px; padding: 0.1em 0.3em; }
pre { margin: 0.8em 0; padding: 12px 14px; background: var(--hover); border-radius: 8px; overflow-x: auto; }
pre code { background: none; padding: 0; white-space: pre; }
hr { border: 0; border-top: 1px solid var(--line); margin: 1.4em 0; }
details { margin: 0.4em 0; }
summary { cursor: pointer; }
details > :not(summary) { margin-left: 1.2em; }
.group { margin: 0.8em 0; padding: 10px 14px; border-radius: 10px; background: var(--hover); }
.columns { display: flex; gap: 24px; margin: 0.6em 0; }
.column { min-width: 0; }
.table { overflow-x: auto; margin: 0.8em 0; }
table { border-collapse: collapse; min-width: 100%; }
th, td { border: 1px solid var(--line); padding: 6px 10px; text-align: left; vertical-align: top; }
th { background: var(--hover); font-weight: 600; }
th > p, td > p { margin: 0; }
mark { color: inherit; border-radius: 3px; padding: 0 2px; }
.mention { font-weight: 500; border-bottom: 1px solid var(--line); }
.picture { margin: 0.8em 0; }
.picture img { display: block; max-width: 100%; height: auto; border-radius: 8px; }
.card { margin: 0.6em 0; padding: 10px 14px; border: 1px solid var(--line); border-radius: 10px; font-weight: 500; }
.left-out { margin: 0.6em 0; padding: 12px 14px; border: 1px dashed var(--line); border-radius: 10px; color: var(--faint); font-size: 0.875rem; }
${Object.entries(TINTS).map(([name, hex]) => `.tint-${name} { background: color-mix(in srgb, ${hex} 22%, transparent); }`).join('\n')}
@media (max-width: 720px) {
  .sheet { margin: 0; border: 0; border-radius: 0; }
  .page { padding: 24px 16px 32px; }
  .cover img { height: 160px; }
  .columns { flex-direction: column; gap: 0; }
}
`
