// A table is drawn as rows on a phone (ObjectCollection); a view can be set to draw the real table,
// which scrolls sideways. The choice is per device (localStorage), like the page width: a list of
// the views, as `<typeId>/<viewId>`.
import { ref, watch } from 'vue'

const KEY = 'vasta.phone-tables'

function stored(): string[] {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(KEY) ?? '[]')
    return Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : []
  } catch {
    return []
  }
}

const asTable = ref<string[]>(stored())

watch(asTable, (views) => {
  try {
    if (views.length) localStorage.setItem(KEY, JSON.stringify(views))
    else localStorage.removeItem(KEY)
  } catch {}
})

const keyOf = (typeId: string, viewId: string) => `${typeId}/${viewId}`

/** Whether this view is drawn as a table on this phone. */
export const phoneTableOn = (typeId: string, viewId: string) => asTable.value.includes(keyOf(typeId, viewId))

export function setPhoneTable(typeId: string, viewId: string, on: boolean) {
  const key = keyOf(typeId, viewId)
  asTable.value = on ? [...new Set([...asTable.value, key])] : asTable.value.filter((k) => k !== key)
}
