import { describe, expect, it } from 'vitest'
import { activePlace, defaultPhonePlaces, phoneBarShown, phoneBarSpace, phoneFloatSpace, phonePlaces } from './phone-places.ts'

const book = { id: 'book', icon: { kind: 'icon' as const, value: 'ph:book' }, pluralName: 'Books' }

describe('phonePlaces', () => {
  it('is Today, Tasks, Inbox, Calendar, Search by default, with or without a Home page', () => {
    expect(defaultPhonePlaces).toEqual(['today', 'tasks', 'inbox', 'calendar', 'search'])
    expect(phonePlaces({ homeId: 'h1', taskTypeId: 'tt' }).map((place) => place.id)).toEqual(['today', 'tasks', 'inbox', 'calendar', 'search'])
    expect(phonePlaces({ taskTypeId: 'tt' }).map((place) => place.id)).toEqual(['today', 'tasks', 'inbox', 'calendar', 'search'])
  })

  it('sends Home to the Home page and leaves it out of a space without one', () => {
    expect(phonePlaces({ homeId: 'h1' }, ['home', 'inbox'])[0]).toMatchObject({ id: 'home', to: '/o/h1' })
    expect(phonePlaces({}, ['home', 'inbox']).map((place) => place.id)).toEqual(['inbox'])
  })

  it('leaves out Tasks in a space without a Task type', () => {
    expect(phonePlaces({}).map((place) => place.id)).toEqual(['today', 'inbox', 'calendar', 'search'])
  })

  it('keeps the order it is given', () => {
    expect(phonePlaces({}, ['search', 'inbox']).map((place) => place.id)).toEqual(['search', 'inbox'])
  })

  it('sends a type to its page with its icon and name, and leaves out one the space does not have', () => {
    expect(phonePlaces({ types: [book] }, ['type:book'])).toEqual([{ id: 'type:book', fallback: 'ph:shapes', to: '/t/book', type: book }])
    expect(phonePlaces({ types: [] }, ['inbox', 'type:book'])).toMatchObject([{ id: 'inbox' }])
    expect(phonePlaces({}, ['type:book'])).toEqual([])
  })

  it('has Today and Home side by side when both are chosen', () => {
    expect(phonePlaces({}, ['today', 'inbox']).map((place) => place.id)).toEqual(['today', 'inbox'])
    expect(phonePlaces({ homeId: 'h1' }, ['home', 'today']).map((place) => place.id)).toEqual(['home', 'today'])
  })

  it('shows the Task type once when it is chosen as Tasks and as a type', () => {
    const task = { id: 'tt', pluralName: 'Tasks', system: 'task' as const }
    const context = { taskTypeId: 'tt', types: [task] }
    expect(phonePlaces(context, ['type:tt', 'tasks', 'inbox']).map((place) => place.id)).toEqual(['tasks', 'inbox'])
    expect(phonePlaces(context, ['type:tt', 'inbox']).map((place) => place.id)).toEqual(['type:tt', 'inbox'])
  })
})

describe('activePlace', () => {
  const places = phonePlaces({ homeId: 'h1', taskTypeId: 'tt' }, ['home', 'tasks', 'inbox', 'calendar', 'search'])
  it('is the place whose page is open', () => {
    expect(activePlace(places, '/o/h1')).toBe('home')
    expect(activePlace(places, '/t/tt')).toBe('tasks')
    expect(activePlace(places, '/inbox')).toBe('inbox')
    expect(activePlace(places, '/calendar')).toBe('calendar')
    expect(activePlace(places, '/day/2026-12-15')).toBe('calendar')
  })
  it('is none elsewhere', () => {
    expect(activePlace(places, '/o/other')).toBeUndefined()
    expect(activePlace(places, '/settings')).toBeUndefined()
  })
  it('marks Today on today, and the calendar on its other views', () => {
    const withToday = phonePlaces({ taskTypeId: 'tt' })
    expect(activePlace(withToday, '/calendar', true)).toBe('today')
    expect(activePlace(withToday, '/calendar', false)).toBe('calendar')
    expect(activePlace(withToday, '/', false)).toBeUndefined()
  })
  it('is the type whose page is open', () => {
    const withType = phonePlaces({ types: [book] }, ['inbox', 'type:book'])
    expect(activePlace(withType, '/t/book')).toBe('type:book')
    expect(activePlace(withType, '/t/other')).toBeUndefined()
  })
  it('marks Today on today next to Home', () => {
    expect(activePlace(phonePlaces({ homeId: 'h1' }, ['home', 'today', 'calendar']), '/calendar', true)).toBe('today')
  })
  it('leaves today to the calendar when Today is not in the bar', () => {
    expect(activePlace(places, '/calendar', true)).toBe('calendar')
  })
})

describe('the bar showing', () => {
  it('is on a phone with the keyboard down', () => {
    expect(phoneBarShown(true, 0)).toBe(true)
    expect(phoneBarShown(true, 80)).toBe(true)
    expect(phoneBarShown(true, 81)).toBe(false)
    expect(phoneBarShown(false, 0)).toBe(false)
  })
  it('takes room only while shown', () => {
    expect(phoneBarSpace(false)).toBe('calc(env(safe-area-inset-bottom) + 0px)')
    expect(phoneBarSpace(true)).toBe('calc(env(safe-area-inset-bottom) + 3.5rem)')
    expect(phoneFloatSpace(false)).toBe(phoneBarSpace(false))
    expect(phoneFloatSpace(true)).toContain('3.5rem + 4.25rem')
  })
})
