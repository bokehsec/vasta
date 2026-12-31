<script setup lang="ts">
// A table drawn as rows on a phone (ObjectCollection decides): the object's icon and whole title (two
// lines at most), and under it the table's fields that have a value, as small values on a wrapping line.
// The title's link covers the row, so a tap anywhere opens the object, except on a link inside a value,
// which lies above it and goes where it says; a long press is the row's menu. Values do not edit here.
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
</script>

<template>
  <div class="divide-y divide-line/70" data-phone-rows>
    <div v-for="object in objects" :key="object.id" data-list-row class="relative rounded-lg px-2 py-2.5 active:bg-hover" @contextmenu="emit('menu', $event, object)">
      <div class="flex items-start gap-3">
        <TypeIcon :icon="object.icon ?? typeOf(object)?.icon" fallback="ph:file-text" :color="objectColor(object, typeOf(object))" class="mt-0.5" />
        <ObjectLink :id="object.id" class="min-w-0 flex-1 after:absolute after:inset-0">
          <span class="line-clamp-2 break-words font-medium leading-snug">{{ displayTitle(object, typeOf(object)) }}</span>
        </ObjectLink>
      </div>
      <div v-if="rowFields(object, typeOf(object), fields).length" class="pointer-events-none relative mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 pl-9 [&_a]:pointer-events-auto" data-row-fields>
        <RowField v-for="field in rowFields(object, typeOf(object), fields)" :key="field.field" :object="object" :field="field" wrap />
      </div>
    </div>
  </div>
</template>
