import { describe, expect, it } from 'vitest'
import { activePlace, defaultPhonePlaces, phoneBarShown, phoneBarSpace, phoneFloatSpace, phonePlaces } from './phone-places.ts'

describe('phonePlaces', () => {
  it('is Home, Tasks, Inbox, Calendar, Search by default', () => {
    expect(defaultPhonePlaces).toEqual(['home', 'tasks', 'inbox', 'calendar', 'search'])
    expect(phonePlaces({ homeId: 'h1', taskTypeId: 'tt' }).map((place) => place.id)).toEqual(['home', 'tasks', 'inbox', 'calendar', 'search'])
  })

  it('sends Home to the Home page; a space without one has Today there', () => {
    expect(phonePlaces({ homeId: 'h1' })[0]).toMatchObject({ id: 'home', to: '/o/h1' })
    expect(phonePlaces({})[0]).toMatchObject({ id: 'today', to: '/day/today' })
  })

  it('leaves out Tasks in a space without a Task type', () => {
    expect(phonePlaces({}).map((place) => place.id)).toEqual(['today', 'inbox', 'calendar', 'search'])
  })

  it('keeps the order it is given', () => {
    expect(phonePlaces({}, ['search', 'inbox']).map((place) => place.id)).toEqual(['search', 'inbox'])
  })
})

describe('activePlace', () => {
  const places = phonePlaces({ homeId: 'h1', taskTypeId: 'tt' })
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
  it('leaves today to the calendar when Home is in the bar', () => {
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
