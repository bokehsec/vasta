// Which places the bottom bar of a phone has, and in what order: one list for all spaces, kept per
// device (localStorage) like the page width. Empty means the defaults; a type is `type:<id>`.
import { ref, watch } from 'vue'
import { defaultPhonePlaces, type PhonePlaceId } from './phone-places.ts'

export const PHONE_BAR_MAX = 5

const PHONE_BAR_KEY = 'vasta.phone-bar'
const BUILT_IN = new Set<string>(['home', 'today', 'tasks', 'inbox', 'calendar', 'search'])

/** The list as it may be kept: known places only, each once, the first five. Anything else is dropped. */
export function cleanPhoneBar(value: unknown): PhonePlaceId[] {
  if (!Array.isArray(value)) return []
  const ids = value.filter((id): id is PhonePlaceId => typeof id === 'string' && (BUILT_IN.has(id) || (id.startsWith('type:') && id.length > 5)))
  return [...new Set(ids)].slice(0, PHONE_BAR_MAX)
}

function stored(): PhonePlaceId[] {
  try {
    return cleanPhoneBar(JSON.parse(localStorage.getItem(PHONE_BAR_KEY) ?? 'null'))
  } catch {
    return []
  }
}

/** What was chosen; empty until someone chooses. */
export const phoneBarChoice = ref<PhonePlaceId[]>(stored())

watch(phoneBarChoice, (ids) => {
  try {
    if (ids.length === 0) localStorage.removeItem(PHONE_BAR_KEY)
    else localStorage.setItem(PHONE_BAR_KEY, JSON.stringify(ids))
  } catch {}
})

export const setPhoneBarChoice = (ids: readonly PhonePlaceId[]) => (phoneBarChoice.value = cleanPhoneBar(ids))

/** The places the bar shows: the choice, or the defaults. */
export const phoneBarIds = (): readonly PhonePlaceId[] => (phoneBarChoice.value.length ? phoneBarChoice.value : defaultPhonePlaces)
