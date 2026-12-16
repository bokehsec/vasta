<script setup lang="ts">
// The bar along the bottom of a phone: Today, Tasks, Inbox, Calendar and Search, or the places the
// person chose (lib/phone-bar-choice.ts, lib/phone-places.ts),
// with the round New button above it on the right: on a type's page it makes a new object of that
// type, as the page's own "+" does; elsewhere it asks which type, as the sidebar's New does. The
// drawer (z-30) and dialogs and sheets (z-40, z-50) cover both. On a whiteboard's page the button is
// away: the board's zoom and undo buttons are in that corner. Hidden while the on-screen keyboard
// is up (App.vue sets --phone-bar-space, which everything that must clear the bar reads).
import { computed, ref } from 'vue'
import { RouterLink, useRoute, useRouter } from 'vue-router'
import type { ObjectType } from '@vasta/core'
import { createObject, isTodayRoute } from '../lib/actions.ts'
import { homeId } from '../lib/home.ts'
import { t, typeName, typePluralName } from '../lib/i18n.ts'
import { phoneBarIds } from '../lib/phone-bar-choice.ts'
import { activePlace, BAR_HEIGHT, NEW_BUTTON_ROOM, phonePlaces, type PhonePlace } from '../lib/phone-places.ts'
import { systemType, typesById, ui, workspace } from '../lib/state.ts'
import { createNew } from '../lib/templates.ts'
import AppIcon from './AppIcon.vue'
import PopoverMenu from './PopoverMenu.vue'
import TypePicker from './TypePicker.vue'

const route = useRoute()
const router = useRouter()

const places = computed(() => phonePlaces({ homeId: homeId.value, taskTypeId: systemType('task')?.id, types: workspace.types }, phoneBarIds()))
const current = computed(() => activePlace(places.value, route.path, isTodayRoute(route)))
const label = (place: PhonePlace) =>
  place.type ? typePluralName(place.type) : place.id === 'tasks' ? typePluralName(systemType('task')) : t(({ home: 'common.home', today: 'common.today', inbox: 'common.inbox', calendar: 'common.calendar', search: 'common.search' } as const)[place.id as 'home'])

/** The place showing, tapped again, goes back to its start (the calendar to today) or to its top; neither adds a step for Back. */
function again(event: MouseEvent, place: PhonePlace) {
  event.preventDefault()
  if (place.id === 'calendar' && route.fullPath !== place.to) void router.replace(place.to!)
  else document.querySelector('main')?.scrollTo({ top: 0, behavior: 'smooth' })
}

/** The type whose page is open: New makes one of it. */
const pageType = computed<ObjectType | undefined>(() => (route.path.startsWith('/t/') ? typesById.value.get(route.params.id as string) : undefined))
const newButton = ref<HTMLElement | null>(null)
const newOpen = ref(false)
const plus = () => (pageType.value ? void createNew(pageType.value) : (newOpen.value = !newOpen.value))
async function pickType(type: ObjectType) {
  newOpen.value = false
  await createObject(type.id)
}
</script>

<template>
  <button
    v-if="!ui.whiteboardPage"
    ref="newButton"
    class="fixed right-4 z-20 grid h-[52px] w-[52px] place-items-center rounded-full bg-ink text-surface shadow-lg active:opacity-80"
    :style="{ bottom: `calc(env(safe-area-inset-bottom) + ${BAR_HEIGHT} + (${NEW_BUTTON_ROOM} - 52px) / 2)` }"
    :aria-label="pageType ? t('nav.newOfType', { type: typeName(pageType) }) : t('common.new')"
    data-phone-new
    @click="plus"
  >
    <AppIcon fallback="ph:plus" :size="24" />
  </button>
  <PopoverMenu v-model:open="newOpen" :anchor="newButton">
    <TypePicker @pick="pickType" />
  </PopoverMenu>
  <nav
    class="fixed inset-x-0 bottom-0 z-20 flex border-t border-line bg-surface pb-[env(safe-area-inset-bottom)]"
    :aria-label="t('nav.places')"
    data-phone-bar
  >
    <template v-for="place in places" :key="place.id">
      <RouterLink v-if="place.to" v-slot="{ href, navigate }" :to="place.to" custom>
        <a
          :href="href"
          class="flex min-w-0 flex-1 flex-col items-center justify-center gap-0.5 px-1 text-xs"
          :class="current === place.id ? 'text-accent' : 'text-ink-soft'"
          :style="{ height: BAR_HEIGHT }"
          :aria-current="current === place.id ? 'page' : undefined"
          :data-place="place.id"
          @click="current === place.id ? again($event, place) : navigate($event)"
        >
          <AppIcon :icon="place.type?.icon" :fallback="place.fallback" :size="22" /><span class="w-full truncate text-center">{{ label(place) }}</span>
        </a>
      </RouterLink>
      <button v-else class="flex min-w-0 flex-1 flex-col items-center justify-center gap-0.5 px-1 text-xs text-ink-soft" :style="{ height: BAR_HEIGHT }" :data-place="place.id" @click="ui.paletteOpen = true">
        <AppIcon :fallback="place.fallback" :size="22" /><span class="w-full truncate text-center">{{ label(place) }}</span>
      </button>
    </template>
  </nav>
</template>
