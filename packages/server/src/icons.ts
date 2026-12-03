// Icons agents may give objects: an emoji, or a Phosphor icon by its Iconify name ("ph:star"), the
// set the app's icon picker offers. Names are checked against the full set from @iconify-json/ph,
// read once when first needed; where it cannot be read (the desktop app's one-file server), any
// well-formed name is taken.
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import type { Icon } from '@vasta/core'

/** A few common icons, for the tools' descriptions and the CLI's help. */
export const COMMON_ICONS = ['ph:star', 'ph:heart', 'ph:bookmark', 'ph:book-open', 'ph:lightbulb', 'ph:flag', 'ph:tag', 'ph:folder', 'ph:briefcase', 'ph:house', 'ph:code', 'ph:music-notes', 'ph:camera', 'ph:airplane', 'ph:coffee', 'ph:leaf', 'ph:rocket', 'ph:target']

export const ICON_HELP = `an emoji ("📚") or a Phosphor icon as ph:<name>, e.g. ${COMMON_ICONS.join(', ')}; weights as ph:<name>-fill, -bold, -duotone, -light or -thin. Every name: https://phosphoricons.com`

type IconSet = { icons: Record<string, { body: string; width?: number; height?: number }>; aliases?: Record<string, { parent: string }>; width?: number; height?: number }

let set: IconSet | null | undefined
let names: Set<string> | null | undefined

function phosphorSet(): IconSet | null {
  if (set === undefined) {
    try {
      set = JSON.parse(readFileSync(createRequire(import.meta.url).resolve('@iconify-json/ph/icons.json'), 'utf8')) as IconSet
    } catch {
      set = null
    }
  }
  return set
}

function phosphorNames(): Set<string> | null {
  if (names === undefined) {
    const icons = phosphorSet()
    names = icons ? new Set([...Object.keys(icons.icons), ...Object.keys(icons.aliases ?? {})]) : null
  }
  return names
}

/** A Phosphor icon ("ph:info") as an inline <svg> in the text's color, for pages the server draws (share-page.ts); undefined when unknown. */
export function phosphorSvg(icon: string, size: number): string | undefined {
  const icons = phosphorSet()
  let name = /^ph:([a-z0-9]+(?:-[a-z0-9]+)*)$/.exec(icon)?.[1]
  if (!icons || !name) return undefined
  if (!icons.icons[name]) name = icons.aliases?.[name]?.parent
  const found = name ? icons.icons[name] : undefined
  if (!found) return undefined
  const width = found.width ?? icons.width ?? 256
  const height = found.height ?? icons.height ?? 256
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${width} ${height}" aria-hidden="true">${found.body}</svg>`
}

/** The Icon a text names, or why it names none. */
export function parseIcon(text: string): Icon | { error: string } {
  const value = text.trim()
  const name = /^(?:ph:)?([a-z0-9]+(?:-[a-z0-9]+)*)$/.exec(value)?.[1]
  if (name) {
    const known = phosphorNames()
    if (known && !known.has(name)) return { error: `unknown icon "${value}": use ${ICON_HELP}` }
    return { kind: 'icon', value: `ph:${name}` }
  }
  if (value.length <= 16 && /\p{Extended_Pictographic}|\p{Regional_Indicator}/u.test(value) && !/[\p{L}\s]/u.test(value)) return { kind: 'emoji', value }
  return { error: `"${value}" is not an icon: use ${ICON_HELP}` }
}
