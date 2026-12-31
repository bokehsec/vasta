import { afterEach, describe, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'

const key = 'vasta.phone-tables'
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
  return import('./phone-table.ts')
}
afterEach(() => vi.unstubAllGlobals())

describe('tables shown as tables on this phone', () => {
  it.each([undefined, '', 'broken', '{"a":1}', '"t/v"'])('starts with none for missing or invalid storage (%s)', async (value) => {
    const { phoneTableOn } = await load(storage(value))
    expect(phoneTableOn('t', 'v')).toBe(false)
  })

  it('restores the saved views after a fresh load', async () => {
    const { phoneTableOn } = await load(storage('["t/v", 3]'))
    expect(phoneTableOn('t', 'v')).toBe(true)
    expect(phoneTableOn('t', 'w')).toBe(false)
    expect(phoneTableOn('u', 'v')).toBe(false)
  })

  it('remembers each view on its own and clears storage when none is left', async () => {
    const saved = storage()
    const { phoneTableOn, setPhoneTable } = await load(saved)
    setPhoneTable('t', 'v', true)
    setPhoneTable('t', 'v', true)
    setPhoneTable('t', 'w', true)
    await nextTick()
    expect(JSON.parse(saved.data.get(key)!)).toEqual(['t/v', 't/w'])
    setPhoneTable('t', 'v', false)
    expect(phoneTableOn('t', 'v')).toBe(false)
    expect(phoneTableOn('t', 'w')).toBe(true)
    setPhoneTable('t', 'w', false)
    await nextTick()
    expect(saved.data.has(key)).toBe(false)
  })

  it('works for this session when storage is unavailable', async () => {
    const denied = () => { throw new Error('storage denied') }
    const { phoneTableOn, setPhoneTable } = await load({ getItem: denied, setItem: denied, removeItem: denied })
    expect(phoneTableOn('t', 'v')).toBe(false)
    setPhoneTable('t', 'v', true)
    await nextTick()
    expect(phoneTableOn('t', 'v')).toBe(true)
    setPhoneTable('t', 'v', false)
    await nextTick()
  })
})
