// The places in the bottom bar of a phone (PhoneBar). They are kept as ids, so each person can
// choose and order them (lib/phone-bar-choice.ts) without touching the bar.
import type { Id, ObjectType } from '@vasta/core'

/** A place of the bar: one of these, or `type:<id>` for an object type's page. */
export type PhonePlaceId = 'home' | 'today' | 'tasks' | 'inbox' | 'calendar' | 'search' | `type:${Id}`

export const defaultPhonePlaces: readonly PhonePlaceId[] = ['home', 'tasks', 'inbox', 'calendar', 'search']

/** Each built-in place's icon (a type's place has its type's own). */
export const placeIcons = { home: 'ph:house', today: 'ph:calendar-check', tasks: 'ph:check-circle', inbox: 'ph:tray', calendar: 'ph:calendar-dots', search: 'ph:magnifying-glass', type: 'ph:shapes' } as const

export type PhoneType = Pick<ObjectType, 'id' | 'icon' | 'pluralName' | 'system'>

export interface PhonePlace {
  id: PhonePlaceId
  fallback: string
  /** Where it goes; none: it opens something (Search). */
  to?: string
  /** The type a `type:<id>` place is: its icon and name. */
  type?: PhoneType
}

/** What a place's address depends on: the space's Home page and Task type, when it has them, and its types. */
export interface PhonePlaceContext {
  homeId?: Id | undefined
  taskTypeId?: Id | undefined
  types?: readonly PhoneType[] | undefined
}

/**
 * The bar's places in order. Home is the space's Home page (Settings › Home); a space without one
 * has Today in its place, since the start page would only open the first pinned item, which may be
 * another place of the bar. A place the space does not have (Tasks without a Task type, a type of
 * another space) is left out. Nothing shows twice: Today chosen too takes Home's slot, and the Task
 * type chosen as a type is Tasks.
 */
export function phonePlaces(context: PhonePlaceContext, ids: readonly PhonePlaceId[] = defaultPhonePlaces): PhonePlace[] {
  const types = new Map((context.types ?? []).map((type) => [type.id, type]))
  const home: PhonePlace | undefined = context.homeId
    ? { id: 'home', fallback: placeIcons.home, to: `/o/${context.homeId}` }
    : ids.includes('today')
      ? undefined
      : { id: 'today', fallback: placeIcons.today, to: '/day/today' }
  const all: Record<Exclude<PhonePlaceId, `type:${string}`>, PhonePlace | undefined> = {
    home,
    today: { id: 'today', fallback: placeIcons.today, to: '/day/today' },
    tasks: context.taskTypeId ? { id: 'tasks', fallback: placeIcons.tasks, to: `/t/${context.taskTypeId}` } : undefined,
    inbox: { id: 'inbox', fallback: placeIcons.inbox, to: '/inbox' },
    calendar: { id: 'calendar', fallback: placeIcons.calendar, to: '/calendar' },
    search: { id: 'search', fallback: placeIcons.search },
  }
  return ids.flatMap((id): PhonePlace | PhonePlace[] => {
    if (!id.startsWith('type:')) return all[id as keyof typeof all] ?? []
    const type = types.get(id.slice('type:'.length))
    const isTasks = type && type.id === context.taskTypeId && ids.includes('tasks')
    return type && !isTasks ? [{ id, fallback: placeIcons.type, to: `/t/${type.id}`, type }] : []
  })
}

/**
 * The place the page at `path` belongs to; none for Search. Today is the calendar's day view of
 * today (`today`: the route is that), so with Today in the bar the calendar is every other view.
 */
export function activePlace(places: readonly PhonePlace[], path: string, today = false): PhonePlaceId | undefined {
  if (today && places.some((place) => place.id === 'today')) return 'today'
  const match = (place: PhonePlace) => (place.id === 'calendar' ? path === '/calendar' || path.startsWith('/day/') : place.id !== 'today' && place.to === path)
  return places.find(match)?.id
}

/** Below this on-screen keyboard height (px) the bar stays; above it the keyboard is up. */
const KEYBOARD_UP = 80

/** The bar and its New button are shown on a phone while the on-screen keyboard is down. */
export const phoneBarShown = (phone: boolean, keyboardInset: number) => phone && keyboardInset <= KEYBOARD_UP

/** The bar's own height, without the safe area under it. */
export const BAR_HEIGHT = '3.5rem'
/** The New button: its size and the gap around it, above the bar. */
export const NEW_BUTTON_ROOM = '4.25rem'

/**
 * `--phone-bar-space`: how much of the screen's bottom the bar covers (the safe area alone when it
 * is not shown). <main> pads by it, so a page that fills the screen (the calendar) ends at the bar
 * and one that scrolls ends above it; pages keep their own room at the end, which clears the New button.
 */
export const phoneBarSpace = (shown: boolean) => `calc(env(safe-area-inset-bottom) + ${shown ? BAR_HEIGHT : '0px'})`

/** `--phone-float-space`: the same with the New button, for what floats above both (the toasts). */
export const phoneFloatSpace = (shown: boolean) => `calc(env(safe-area-inset-bottom) + ${shown ? `${BAR_HEIGHT} + ${NEW_BUTTON_ROOM}` : '0px'})`
