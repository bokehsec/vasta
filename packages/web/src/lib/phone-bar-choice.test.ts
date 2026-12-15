import { afterEach, describe, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'

const key = 'vasta.phone-bar'
function storage(value?: string) {
  const data = new Map(value === undefined ? [] : [[key, value]])
  return {
    getItem: (name: string) => data.get(name) ?? null,
    setItem: (name: string, text: string) => { data.set(name, text) },
    removeItem: (name: string) => { data.delete(name) },
    data,
  }
}
async function load(saved: unknown) {
  vi.resetModules()
  vi.stubGlobal('localStorage', saved)
  return import('./phone-bar-choice.ts')
}
afterEach(() => vi.unstubAllGlobals())

describe('the phone bar choice on this device', () => {
  it.each([undefined, '', 'broken', '{}', '"home"', '[]', '[1,null]'])('means the defaults for missing or invalid storage (%s)', async (value) => {
    const { phoneBarChoice, phoneBarIds } = await load(storage(value))
    expect(phoneBarChoice.value).toEqual([])
    expect(phoneBarIds()).toEqual(['today', 'tasks', 'inbox', 'calendar', 'search'])
  })

  it('restores the order after a fresh load', async () => {
    const { phoneBarIds } = await load(storage('["search","type:t1","home"]'))
    expect(phoneBarIds()).toEqual(['search', 'type:t1', 'home'])
  })

  it('drops damaged entries and duplicates, and cuts at five', async () => {
    const { phoneBarChoice } = await load(storage(JSON.stringify(['inbox', 'nope', 3, 'type:', 'inbox', 'today', 'type:a', 'tasks', 'home', 'search'])))
    expect(phoneBarChoice.value).toEqual(['inbox', 'today', 'type:a', 'tasks', 'home'])
  })

  it('remembers changes and clears the override when the choice is emptied', async () => {
    const saved = storage()
    const { setPhoneBarChoice, phoneBarIds } = await load(saved)
    setPhoneBarChoice(['calendar', 'type:t1'])
    await nextTick()
    expect(saved.data.get(key)).toBe('["calendar","type:t1"]')
    expect(phoneBarIds()).toEqual(['calendar', 'type:t1'])
    setPhoneBarChoice([])
    await nextTick()
    expect(saved.data.has(key)).toBe(false)
    expect(phoneBarIds()).toEqual(['today', 'tasks', 'inbox', 'calendar', 'search'])
  })

  it('cleans a list before keeping it', async () => {
    const { setPhoneBarChoice, phoneBarChoice } = await load(storage())
    setPhoneBarChoice(['home', 'home', 'search', 'bad' as never])
    expect(phoneBarChoice.value).toEqual(['home', 'search'])
    await nextTick()
  })

  it('uses the defaults when storage is unavailable and still lets this session choose', async () => {
    const denied = () => { throw new Error('storage denied') }
    const { phoneBarIds, setPhoneBarChoice } = await load({ getItem: denied, setItem: denied, removeItem: denied })
    expect(phoneBarIds()).toHaveLength(5)
    setPhoneBarChoice(['inbox'])
    await nextTick()
    expect(phoneBarIds()).toEqual(['inbox'])
    setPhoneBarChoice([])
    await nextTick()
  })
})
