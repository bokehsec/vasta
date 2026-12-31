<script setup lang="ts">
// One field of an object on a row (a list's fields, a phone's table rows), drawn like the same field in a table cell.
import type { ObjectSummary } from '@vasta/core'
import type { ListField } from '../lib/columns.ts'
import { formatDate, formatRelative } from '../lib/format.ts'
import { typeName } from '../lib/i18n.ts'
import { typesById } from '../lib/state.ts'
import AppIcon from './AppIcon.vue'
import ObjectChip from './ObjectChip.vue'
import PropertyDisplay from './PropertyDisplay.vue'

const props = defineProps<{
  object: ObjectSummary
  field: ListField
  /** Chips wrap onto more lines (text stays on one, cut short); a list row keeps all on one. */
  wrap?: boolean
}>()
const CHIPS = new Set(['select', 'relation', 'person'])
const type = () => typesById.value.get(props.object.typeId)
</script>

<template>
  <span
    :data-row-field="field.field"
    class="inline-flex min-w-0 items-center gap-1 text-xs text-ink-soft"
    :class="wrap ? 'max-w-full' : 'overflow-hidden [&_span]:min-w-0 [&_span]:truncate'"
    :title="field.label"
  >
    <AppIcon :fallback="field.icon" :size="12" class="shrink-0 text-ink-faint" />
    <span v-if="field.field === 'tags' || field.field === 'collections'" class="flex gap-1" :class="wrap ? 'flex-wrap' : 'overflow-hidden'">
      <ObjectChip v-for="id in field.field === 'tags' ? object.tagIds : object.collectionIds" :key="id" :id="id" :tag="field.field === 'tags'" />
    </span>
    <span v-else-if="field.field === 'type'" class="truncate">{{ type() ? typeName(type()!) : '' }}</span>
    <span v-else-if="field.field === 'createdAt' || field.field === 'updatedAt'" class="truncate">{{ formatRelative(object[field.field]) }}</span>
    <span v-else-if="field.field === 'createdVia' || field.field === 'updatedVia'" class="truncate">{{ object[field.field] }}</span>
    <span v-else-if="field.field === 'date'" class="truncate">{{ object.date ? formatDate(object.date) : '' }}</span>
    <span v-else-if="field.field === 'host'" class="truncate">{{ object.media?.host?.replace(/^www\./, '') }}</span>
    <PropertyDisplay v-else-if="field.def" :def="field.def" :value="object.props[field.field]" :object="object" :wrap="wrap && CHIPS.has(field.def.kind)" />
  </span>
</template>
