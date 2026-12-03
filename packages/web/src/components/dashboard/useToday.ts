// What is on today in the open space (the calendar's day: entries and the daily note), for the
// dashboard's Agenda and Today's note tiles. Loaded when a tile opens and again when something
// changes in the space (debounced), or the day turns.
// Our build: `entries` are what the Calendar's day lists (CalendarPage): overdue tasks with
// today's, a task's plan and deadline on one day as one entry, closed tasks left out unless the
// Calendar shows them, and a task ticked here kept, checked and struck with Undo, until the next
// fresh look (lib/use-completion.ts).
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { isClosedTask, type CalendarEntry, type CalendarSource, type Id } from '@vasta/core'
import { dayKey } from '../../lib/actions.ts'
import { api } from '../../lib/api.ts'
import { viewerTimeZone } from '../../lib/calendar.ts'
import { mergeTaskDates } from '../../lib/calendar-tasks.ts'
import { onChange } from '../../lib/events.ts'
import { preference } from '../../lib/preferences.ts'
import { cachedSummary, primeSummaries, typesById, workspace } from '../../lib/state.ts'
import { useEntryCompletion } from '../../lib/use-completion.ts'

export function useToday() {
  const day = ref(dayKey())
  const fetched = ref<CalendarEntry[]>([])
  const showClosed = preference<boolean>('calendar/show-closed', false, { scope: 'account' })
  const leftOut = (entry: CalendarEntry) => {
    if (showClosed.value || !entry.objectId) return false
    const summary = cachedSummary(entry.objectId)
    return !!summary && isClosedTask(typesById.value.get(summary.typeId), summary)
  }
  const selected = computed(() => mergeTaskDates(fetched.value.filter((entry) => !leftOut(entry)), cachedSummary, typesById.value))
  const { merge, settle } = useEntryCompletion({ selected: () => selected.value, resetOn: () => `${day.value}\u0000${showClosed.value}` })
  const entries = computed(() => merge(selected.value))
  const sources = ref(new Map<Id, CalendarSource>())
  const noteId = ref<Id | undefined>()
  const loaded = ref(false)
  let seq = 0

  async function load() {
    const space = workspace.space
    if (!space) return
    const id = ++seq
    day.value = dayKey()
    try {
      const data = await api.calendar(space.id, day.value, day.value, viewerTimeZone(), day.value)
      if (id !== seq) return
      primeSummaries(data.objects)
      fetched.value = [...data.entries.filter((e) => e.kind !== 'daily-note'), ...data.overdue]
      settle()
      noteId.value = data.entries.find((e) => e.kind === 'daily-note' && e.startDay === day.value)?.objectId
    } catch {
      // Offline without a replica: keep what was shown.
    } finally {
      if (id === seq) loaded.value = true
    }
  }

  async function loadSources() {
    if (!workspace.space) return
    const list = await api.calendarSources(workspace.space.id).catch(() => [] as CalendarSource[])
    sources.value = new Map(list.map((s) => [s.id, s]))
  }

  let timer: ReturnType<typeof setTimeout> | undefined
  const later = () => {
    clearTimeout(timer)
    timer = setTimeout(load, 800)
  }
  const stop = onChange((event) => {
    if (event.kind === 'object' || event.kind === 'calendar') later()
  })
  // The day turns while the page stays open.
  const clock = setInterval(() => day.value !== dayKey() && void load(), 60_000)

  onMounted(() => {
    void load()
    void loadSources()
  })
  onBeforeUnmount(() => {
    stop()
    clearTimeout(timer)
    clearInterval(clock)
  })

  return { day, entries, sources, noteId, loaded, load }
}
