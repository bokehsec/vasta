<script setup lang="ts">
// Which places the bottom bar of a phone has, and in what order: up to five, kept on this device
// (lib/phone-bar-choice.ts). Shown on a phone only; a computer has no bar.
import { computed } from 'vue'
import type { Icon } from '@vasta/core'
import { t, typePluralName } from '../../lib/i18n.ts'
import { homeId } from '../../lib/home.ts'
import { phoneBarIds, PHONE_BAR_MAX, setPhoneBarChoice } from '../../lib/phone-bar-choice.ts'
import { placeIcons, type PhonePlaceId } from '../../lib/phone-places.ts'
import { systemType, typesById, workspace } from '../../lib/state.ts'
import AppIcon from '../AppIcon.vue'
import { label, secondary } from './styles.ts'

interface Row {
  id: PhonePlaceId
  name: string
  icon?: Icon | undefined
  fallback: string
  /** Said under the name when the bar leaves this place out in this space. */
  note?: string | undefined
}

const BUILT_IN = ['home', 'today', 'tasks', 'inbox', 'calendar', 'search'] as const
const BUILT_IN_NAMES = { home: 'common.home', today: 'common.today', inbox: 'common.inbox', calendar: 'common.calendar', search: 'common.search' } as const

/** A type of another space keeps its place in the list (the bar leaves it out there), so it can still be moved or removed. */
function row(id: PhonePlaceId): Row {
  if (id.startsWith('type:')) {
    const type = typesById.value.get(id.slice('type:'.length))
    return { id, name: type ? typePluralName(type) : t('settings.appearance.phoneBarOtherSpace'), icon: type?.icon, fallback: placeIcons.type }
  }
  const place = id as (typeof BUILT_IN)[number]
  // Home without a Home page stays in the list so it can be moved or removed; the bar leaves it out (lib/phone-places.ts).
  const note = place === 'home' && !homeId.value ? t('settings.appearance.phoneBarHomeNote') : undefined
  return { id, name: place === 'tasks' ? typePluralName(systemType('task')) || t('common.tasks') : t(BUILT_IN_NAMES[place]), fallback: placeIcons[place], note }
}

const chosen = computed(() => phoneBarIds().map(row))
const addable = computed(() => {
  const ids = phoneBarIds()
  // The Task type is the Tasks place.
  const types = workspace.types.filter((type) => type.system !== 'task').map((type) => `type:${type.id}` as const)
  // Home only where the space has a Home page.
  const built = BUILT_IN.filter((id) => id !== 'home' || homeId.value)
  return [...built, ...types].filter((id) => !ids.includes(id)).map(row)
})
const full = computed(() => chosen.value.length >= PHONE_BAR_MAX)

function move(index: number, offset: number) {
  const ids = [...phoneBarIds()]
  const target = index + offset
  const id = ids[index]
  if (id === undefined || target < 0 || target >= ids.length) return
  ids[index] = ids[target]!
  ids[target] = id
  setPhoneBarChoice(ids)
}
const remove = (id: PhonePlaceId) => phoneBarIds().length > 1 && setPhoneBarChoice(phoneBarIds().filter((other) => other !== id))
function add(event: Event) {
  const select = event.target as HTMLSelectElement
  const id = addable.value.find((place) => place.id === select.value)?.id
  if (id && !full.value) setPhoneBarChoice([...phoneBarIds(), id])
  select.value = ''
}
const button = 'grid h-11 w-11 shrink-0 place-items-center rounded-md hover:bg-hover disabled:opacity-30'
</script>

<template>
  <div role="group" aria-labelledby="phone-bar-title" data-phone-bar-settings>
    <span id="phone-bar-title" :class="label">{{ t('settings.appearance.phoneBar') }}</span>
    <ol class="mt-1.5 divide-y divide-line rounded-lg border border-line">
      <li v-for="(place, index) in chosen" :key="place.id" class="flex min-h-12 items-center gap-2 pl-3 pr-1" :data-phone-bar-item="place.id">
        <AppIcon :icon="place.icon" :fallback="place.fallback" :size="20" />
        <span class="min-w-0 flex-1 break-words py-1.5 text-sm"><span data-name>{{ place.name }}</span><span v-if="place.note" class="block text-xs text-ink-faint" data-note>{{ place.note }}</span></span>
        <button :class="button" :aria-label="`${t('nav.moveUp')}: ${place.name}`" :disabled="index === 0" data-move="up" @click="move(index, -1)"><AppIcon fallback="ph:arrow-up" :size="18" /></button>
        <button :class="button" :aria-label="`${t('nav.moveDown')}: ${place.name}`" :disabled="index === chosen.length - 1" data-move="down" @click="move(index, 1)"><AppIcon fallback="ph:arrow-down" :size="18" /></button>
        <button :class="button" :aria-label="`${t('common.remove')}: ${place.name}`" :disabled="chosen.length === 1" data-remove @click="remove(place.id)"><AppIcon fallback="ph:x" :size="18" /></button>
      </li>
    </ol>
    <label class="mt-3 block">
      <span :class="label">{{ t('settings.appearance.phoneBarAdd') }}</span>
      <select class="mt-1.5 block min-h-11 w-full rounded-md border border-line bg-surface px-2 py-1.5 text-sm disabled:opacity-40" :disabled="full || !addable.length" data-phone-bar-add @change="add">
        <option value="">{{ full ? t('settings.appearance.phoneBarFull', { max: PHONE_BAR_MAX }) : t('settings.appearance.phoneBarChoose') }}</option>
        <option v-for="place in addable" :key="place.id" :value="place.id">{{ place.name }}</option>
      </select>
    </label>
    <div class="mt-3 flex flex-wrap items-center gap-3">
      <button :class="secondary" class="min-h-11" data-phone-bar-reset @click="setPhoneBarChoice([])">{{ t('settings.appearance.phoneBarReset') }}</button>
      <span class="min-w-0 flex-1 text-xs text-ink-faint">{{ t('settings.appearance.phoneBarHint') }}</span>
    </div>
  </div>
</template>
