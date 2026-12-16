<script setup lang="ts">
// A table drawn as rows on a phone (ObjectCollection decides): the object's icon and whole title (two
// lines at most), and under it the table's fields that have a value, as small values on a wrapping line.
// A tap anywhere on the row opens the object (like a click on a title in the table), except on a link
// inside a value, which goes where it says; a long press is the row's menu. Values do not edit here,
// except a ticked checkbox, which a tap unticks (`checked` and `toggle`: ObjectCollection saves it as
// the table's cell does); it shows with its name, since a row has no column header. One that is off
// is skipped like any empty value, so it is ticked on the object's page.
import type { ObjectSummary } from '@vasta/core'
import AppIcon from './AppIcon.vue'
import { rowFields, type ListField } from '../lib/columns.ts'
import { displayTitle } from '../lib/format.ts'
import { typesById } from '../lib/state.ts'
import { objectColor } from '../lib/tags.ts'
import ObjectLink from './ObjectLink.vue'
import RowField from './RowField.vue'
import TypeIcon from './TypeIcon.vue'

const props = defineProps<{
  objects: ObjectSummary[]
  fields: ListField[]
  /** A checkbox's value on a row, where rows can untick it (left out: values only show). */
  checked?: (object: ObjectSummary, field: ListField) => boolean
}>()
const emit = defineEmits<{ menu: [event: MouseEvent, object: ObjectSummary]; toggle: [object: ObjectSummary, field: ListField] }>()
const fieldsOf = (object: ObjectSummary) => rowFields(object, typeOf(object), props.fields)
const typeOf = (object: ObjectSummary) => typesById.value.get(object.typeId)
/** A link inside a value (a related object, an address) handles its own tap; the row's link would cancel it. */
function ownLink(event: MouseEvent) {
  const link = (event.target as Element).closest('a')
  if (link && link !== (event.currentTarget as Element).parentElement) event.stopPropagation()
}
</script>

<template>
  <div class="divide-y divide-line/70" data-phone-rows>
    <ObjectLink v-for="object in objects" :key="object.id" :id="object.id" data-list-row class="block rounded-lg px-2 py-2.5 active:bg-hover" @contextmenu="emit('menu', $event, object)">
      <span class="flex items-start gap-3">
        <TypeIcon :icon="object.icon ?? typeOf(object)?.icon" fallback="ph:file-text" :color="objectColor(object, typeOf(object))" class="mt-0.5" />
        <span class="line-clamp-2 min-w-0 flex-1 break-words font-medium leading-snug">{{ displayTitle(object, typeOf(object)) }}</span>
      </span>
      <span v-if="fieldsOf(object).length" class="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 pl-9" data-row-fields @click="ownLink">
        <template v-for="field in fieldsOf(object)" :key="field.field">
          <!-- 44px to tap, without making the line taller. -->
          <span
            v-if="checked && field.def?.kind === 'checkbox'"
            role="checkbox"
            tabindex="0"
            :aria-checked="checked(object, field)"
            :data-row-field="field.field"
            class="-my-2.5 inline-flex min-h-11 min-w-0 items-center gap-1.5 text-xs text-ink-soft"
            @click.stop.prevent="emit('toggle', object, field)"
            @keydown.enter.space.stop.prevent="emit('toggle', object, field)"
          >
            <AppIcon :fallback="checked(object, field) ? 'ph:check-square-fill' : 'ph:square'" :size="18" class="shrink-0" :class="checked(object, field) ? 'text-accent' : 'text-ink-faint'" />
            <span class="truncate">{{ field.label }}</span>
          </span>
          <RowField v-else :object="object" :field="field" wrap />
        </template>
      </span>
    </ObjectLink>
  </div>
</template>
