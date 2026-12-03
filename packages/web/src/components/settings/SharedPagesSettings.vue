<script setup lang="ts">
// The current space's public links (docs/sharing.md): every member sees all of them, opens the
// page, copies its link or stops it. Rows wrap on a narrow screen rather than cut a label.
import { computed, ref, watch } from 'vue'
import type { Id } from '@vasta/core'
import type { SpaceShare } from '../../lib/api.ts'
import { deleteButton, greyButton } from '../../lib/buttons.ts'
import { t } from '../../lib/i18n.ts'
import { objectPath } from '../../lib/open.ts'
import { confirmDialog } from '../../lib/overlays.ts'
import { copyShareLink, shareDate, shares, spaceShares, stopShare } from '../../lib/shares.ts'
import { workspace } from '../../lib/state.ts'
import { bodyText, metaText } from '../../lib/type-scale.ts'
import AppIcon from '../AppIcon.vue'
import SettingsSection from './SettingsSection.vue'
import { errorText } from './styles.ts'

const list = ref<SpaceShare[] | null>(null)
const error = ref('')

async function load(spaceId: Id | undefined) {
  if (!spaceId) return
  error.value = ''
  try {
    list.value = await spaceShares(spaceId)
  } catch {
    error.value = t('share.needsServer')
  }
}
watch(() => workspace.space?.id, load, { immediate: true })

/** As the pages know their links now: one stopped or changed elsewhere (a page's dialog) follows here. */
const live = computed(() =>
  (list.value ?? []).flatMap((share) => {
    const now = shares.get(share.objectId)
    return now ? [{ ...share, ...now }] : []
  })
)

const metaOf = (share: SpaceShare) =>
  t('settings.shares.meta', {
    name: share.sharedBy || t('settings.shares.someone'),
    date: shareDate(share.createdAt),
    expiry: share.expiresAt ? t('settings.shares.stopsOn', { date: shareDate(share.expiresAt) }) : t('settings.shares.neverExpires'),
  })

async function stop(share: SpaceShare) {
  const ok = await confirmDialog({ title: t('share.stopTitle'), message: t('share.stopMessage'), confirmLabel: t('share.stop'), danger: true })
  if (!ok) return
  try {
    await stopShare(share.objectId)
  } catch {
    error.value = t('share.needsServer')
  }
}
</script>

<template>
  <SettingsSection id="shared-pages" :title="t('settings.section.sharedPages')" :description="t('settings.shares.desc')">
    <p v-if="list && !live.length" class="text-ink-soft" :class="bodyText" data-shares-empty>{{ t('settings.shares.empty') }}</p>
    <ul v-else-if="live.length" class="divide-y divide-line rounded-xl border border-line" data-shares-list>
      <li v-for="share in live" :key="share.objectId" class="flex flex-wrap items-center gap-x-3 gap-y-2 px-3 py-2.5" :class="bodyText" data-share-row>
        <AppIcon fallback="ph:globe" class="shrink-0 text-accent" />
        <div class="min-w-[12rem] flex-1">
          <RouterLink :to="objectPath(share.objectId)" class="font-medium text-ink hover:underline">{{ share.title }}</RouterLink>
          <p class="text-ink-faint" :class="metaText">{{ metaOf(share) }}</p>
        </div>
        <div class="flex flex-wrap gap-2">
          <button type="button" :class="greyButton" data-share-row-copy @click="copyShareLink(share.code)">{{ t('share.copyLink') }}</button>
          <button type="button" :class="deleteButton" data-share-row-stop @click="stop(share)">{{ t('share.stop') }}</button>
        </div>
      </li>
    </ul>
    <p v-if="error" :class="errorText" class="mt-2" role="alert">{{ error }}</p>
  </SettingsSection>
</template>
