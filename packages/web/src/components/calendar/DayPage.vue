<script setup lang="ts">
// The calendar's Day view, which is also Today: what is scheduled that day, its daily note
// (edited in place, with what refers to the day), and what was created that day. Today starts
// with the tasks that are late (OverdueSection).
import { computed, inject, provide, ref, watch } from 'vue'
import { defaultTemplate, type CalendarEntry, type CalendarSource, type Id, type ObjectSummary } from '@vasta/core'
import { ENTRY_DRAGGING, drag } from '../../lib/calendar-drag.ts'
import { formatClock, isToday, isoWeek } from '../../lib/calendar.ts'
import { greyButton, mainButton } from '../../lib/buttons.ts'
import { displayTitle } from '../../lib/format.ts'
import { formatLocale, t, typeName } from '../../lib/i18n.ts'
import { cachedSummary, systemType, typesById } from '../../lib/state.ts'
import { dayTaskGroups } from '../../lib/calendar-tasks.ts'
import { ENTRY_COMPLETION } from '../../lib/completion-feedback.ts'
import { pageWidthClass } from '../../lib/page-width.ts'
import { templatesOf } from '../../lib/templates.ts'
import { bodyText, metaText, pageTitle, sectionHeading } from '../../lib/type-scale.ts'
import ObjectPage from '../../views/ObjectPage.vue'
import AppIcon from '../AppIcon.vue'
import TipsCard from '../TipsCard.vue'
import TypeIcon from '../TypeIcon.vue'
import CalendarEntryItem from './CalendarEntryItem.vue'
import OverdueSection from './OverdueSection.vue'
import HabitChecklist from '../HabitChecklist.vue'
import FoodDay from '../nutrition/FoodDay.vue'
import ObjectLink from '../ObjectLink.vue'

const props = defineProps<{
  day: string
  noteId?: Id | undefined
  entries: CalendarEntry[]
  /** The tasks late today, shown first on today (none for another day). */
  overdue?: CalendarEntry[]
  sources: Map<Id, CalendarSource>
  created: ObjectSummary[]
  /** The daily note is being made. */
  starting?: boolean
  /** Show the day's habits here (when the calendar's side column, which has them, is hidden). */
  habits?: boolean
}>()
const emit = defineEmits<{ details: [entry: CalendarEntry, element: HTMLElement]; create: [element: HTMLElement]; 'start-note': [text?: string]; moved: [] }>()

const draft = ref('')
/** The daily note is built with columns, which need room. */
const noteColumns = ref(false)
watch(() => [props.day, props.noteId], () => {
  draft.value = ''
  noteColumns.value = false
}, { flush: 'sync' })
/** The Daily note type has a default template: the note starts from it, not from what is typed here. */
const hasTemplate = computed(() => {
  const type = systemType('daily-note')
  return !!type && !!defaultTemplate(templatesOf(type.id), type.id)
})

// A list is no place to drag entries to another day or time.
provide(ENTRY_DRAGGING, { movable: () => false, resizable: () => false, drop: () => {} })

const weekday = computed(() => new Intl.DateTimeFormat(formatLocale.value, { weekday: 'long', timeZone: 'UTC' }).format(new Date(`${props.day}T00:00:00.000Z`)))
const date = computed(() => new Intl.DateTimeFormat(formatLocale.value, { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${props.day}T00:00:00.000Z`)))

/** All-day entries first, then by time. */
const completion = inject(ENTRY_COMPLETION, undefined)
const grouped = computed(() => dayTaskGroups([...props.entries].sort((a, b) => Number(b.allDay) - Number(a.allDay) || a.start.localeCompare(b.start)), cachedSummary, typesById.value, (entry) => !!completion?.retained(entry)))
const scheduled = computed(() => grouped.value.scheduled)
const taskSections = computed(() => [
  { id: 'planned', title: 'Planned for this day', icon: 'ph:calendar-blank', rows: grouped.value.planned },
  { id: 'due', title: 'Due by this day', icon: 'ph:flag', rows: grouped.value.due },
  { id: 'completed', title: 'Completed', icon: 'ph:check-circle', rows: grouped.value.completed },
  { id: 'dropped', title: 'Dropped', icon: 'ph:x-circle', rows: grouped.value.dropped },
].filter((section) => section.rows.length))
</script>

<template>
  <div class="mx-auto px-6 pb-32 pt-8 md:px-10 md:pt-12" :class="pageWidthClass(noteColumns)">
    <div class="flex items-center gap-2 font-medium" :class="bodyText">
      <span class="text-accent first-letter:uppercase">{{ weekday }}</span>
      <span v-if="isToday(day)" class="rounded-md bg-accent/10 px-1.5 py-0.5 text-accent" :class="metaText">{{ t('common.today') }}</span>
    </div>
    <h1 class="mt-1 flex flex-wrap items-baseline gap-x-3" :class="pageTitle">
      <span>{{ date }}</span>
      <span class="font-normal tracking-normal text-ink-faint" :class="bodyText">{{ t('calendar.day.weekNumber', { number: isoWeek(day) }) }}</span>
    </h1>

    <OverdueSection v-if="isToday(day) && overdue?.length" :entries="overdue" variant="day-task" class="!mt-6" @details="(e, el) => emit('details', e, el)" @moved="emit('moved')" />
    <TipsCard v-if="isToday(day)" class="mt-6" />
    <HabitChecklist v-if="habits" :day="day" variant="inline" class="mt-8" />
    <FoodDay :key="day" :day="day" class="mt-8" />

    <section
      class="mt-8 rounded-xl transition-colors"
      :class="drag.active && drag.mode === 'schedule' && drag.target && !drag.target.unschedule && drag.target.day === day ? 'bg-accent/10 p-2 -mx-2 ring-1 ring-accent/40' : ''"
      :data-day="day"
    >
      <div class="mb-2 flex items-center">
        <h2 :class="sectionHeading"><AppIcon fallback="ph:clock" /> {{ t('calendar.day.onThisDay') }}</h2>
        <button class="ml-auto" :class="greyButton" @click="emit('create', $event.currentTarget as HTMLElement)">
          <AppIcon fallback="ph:plus" :size="13" /> {{ t('common.add') }}
        </button>
      </div>
      <p v-if="!scheduled.length && !taskSections.length" class="rounded-lg border border-dashed border-line px-3 py-3 text-ink-faint" :class="bodyText">Nothing scheduled. Planned tasks, deadlines, dated objects and events show here.</p>
      <div v-if="scheduled.length" class="space-y-1">
        <div v-for="entry in scheduled" :key="entry.key" class="flex items-stretch gap-3">
          <span class="w-14 shrink-0 pt-1 text-right tabular-nums text-ink-faint" :class="metaText">{{ entry.allDay ? t('dateEditor.allDay') : formatClock(entry.start) }}</span>
          <div class="min-w-0 flex-1" :class="bodyText">
            <CalendarEntryItem :entry="entry" variant="block" :source="sources.get(entry.sourceId ?? '')" @details="(e, el) => emit('details', e, el)" />
          </div>
        </div>
      </div>
    </section>

    <section v-for="section in taskSections" :key="section.id" class="mt-8" :data-task-section="section.id">
      <h2 :class="sectionHeading" class="mb-3"><AppIcon :fallback="section.icon" /> {{ section.title }} <span class="font-normal text-ink-faint" :class="metaText">{{ section.rows.length }}</span></h2>
      <div class="space-y-1.5">
        <CalendarEntryItem v-for="row in section.rows" :key="row.key" :entry="row" variant="day-task" @details="(e, el) => emit('details', e, el)" />
      </div>
    </section>

    <section class="mt-10">
      <div class="mb-3 flex items-center">
        <h2 :class="sectionHeading"><AppIcon fallback="ph:calendar-check" /> {{ t('builtin.type.daily-note.one') }}</h2>
        <ObjectLink v-if="noteId" :id="noteId" class="ml-auto flex items-center gap-1 rounded-md px-2 py-1 text-ink-faint hover:bg-hover hover:text-ink" :class="metaText">
          {{ t('common.open') }} <AppIcon fallback="ph:arrow-up-right" :size="12" />
        </ObjectLink>
      </div>
      <ObjectPage v-if="noteId" :id="noteId" :key="noteId" variant="embedded" :backlinks-title="t('calendar.day.referencesTitle')" @columns="noteColumns = $event" />
      <button v-else-if="hasTemplate" :class="greyButton" :disabled="starting" @click="emit('start-note')">
        <AppIcon fallback="ph:plus" /> {{ starting ? t('calendar.day.starting') : t('calendar.day.startNote') }}
      </button>
      <form v-else class="space-y-2" @submit.prevent="draft.trim() && emit('start-note', draft)">
        <textarea v-model="draft" :disabled="starting" :aria-label="t('builtin.type.daily-note.one')" :placeholder="t('calendar.day.notePlaceholder')" class="w-full rounded-lg border border-line bg-surface px-3 py-2" :class="bodyText" rows="3" />
        <button :class="mainButton" :disabled="starting || !draft.trim()">
          {{ starting ? t('object.saving') : t('calendar.day.saveNote') }}
        </button>
      </form>
    </section>

    <section v-if="created.length" class="mt-10">
      <h2 :class="sectionHeading" class="mb-2"><AppIcon fallback="ph:sparkle" /> {{ t('calendar.day.createdOnDay') }} <span class="font-normal text-ink-faint" :class="metaText">{{ created.length }}</span></h2>
      <ObjectLink v-for="object in created" :key="object.id" :id="object.id" class="flex items-center gap-2.5 rounded-lg px-2 py-1.5 hover:bg-hover" :class="bodyText">
        <TypeIcon :icon="object.icon ?? typesById.get(object.typeId)?.icon" fallback="ph:file-text" :color="typesById.get(object.typeId)?.color" />
        <span class="min-w-0 flex-1 truncate">{{ displayTitle(object, typesById.get(object.typeId)) }}</span>
        <span class="shrink-0 text-ink-faint" :class="metaText">{{ typesById.get(object.typeId) ? typeName(typesById.get(object.typeId)!) : '' }}</span>
      </ObjectLink>
    </section>
  </div>
</template>
