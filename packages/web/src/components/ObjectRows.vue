<script setup lang="ts">
// A table drawn as rows on a phone (ObjectCollection decides): the object's icon and whole title (two
// lines at most), and under it the table's fields that have a value, as small values on a wrapping line.
// A tap anywhere on the row opens the object (like a click on a title in the table), except on a link
// inside a value, which goes where it says; a long press is the row's menu. Values do not edit here.
import type { ObjectSummary } from '@vasta/core'
import { rowFields, type ListField } from '../lib/columns.ts'
import { displayTitle } from '../lib/format.ts'
import { typesById } from '../lib/state.ts'
import { objectColor } from '../lib/tags.ts'
import ObjectLink from './ObjectLink.vue'
import RowField from './RowField.vue'
import TypeIcon from './TypeIcon.vue'

defineProps<{ objects: ObjectSummary[]; fields: ListField[] }>()
const emit = defineEmits<{ menu: [event: MouseEvent, object: ObjectSummary] }>()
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
      <span v-if="rowFields(object, typeOf(object), fields).length" class="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 pl-9" data-row-fields @click="ownLink">
        <RowField v-for="field in rowFields(object, typeOf(object), fields)" :key="field.field" :object="object" :field="field" wrap />
      </span>
    </ObjectLink>
  </div>
</template>
