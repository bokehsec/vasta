<script setup lang="ts">
// "Share publicly" (docs/sharing.md): a public, read-only link to one page, for anyone without an
// account. A switch starts it (never expiring) and stops it; while it is on, the full link to copy
// or open, when it stops working (never, in 7 or in 30 days) and what readers see. A centred dialog
// on a wide screen, a sheet from the bottom on a phone. Button rows wrap rather than cut a label.
import { computed, onMounted, ref } from 'vue'
import type { Id } from '@vasta/core'
import { serverApi } from '../lib/api.ts'
import { deleteButton, greyButton, mainButton } from '../lib/buttons.ts'
import { t } from '../lib/i18n.ts'
import { confirmDialog } from '../lib/overlays.ts'
import { SHARE_EXPIRIES, changeExpiry, copyShareLink, expiryOf, shareDate, shareLink, shares, startShare, stopShare, type ShareExpiry } from '../lib/shares.ts'
import { bodyText, metaText } from '../lib/type-scale.ts'
import AppIcon from './AppIcon.vue'
import BottomSheet from './BottomSheet.vue'

const props = defineProps<{ objectId: Id }>()
const emit = defineEmits<{ close: [] }>()

const share = computed(() => shares.get(props.objectId) ?? null)
const link = computed(() => (share.value ? shareLink(share.value.code) : ''))
const expiry = computed(() => (share.value ? expiryOf(share.value) : null))
const loading = ref(!shares.has(props.objectId))
const busy = ref(false)
const failed = ref(false)

onMounted(async () => {
  if (!loading.value) return
  try {
    shares.set(props.objectId, await serverApi.share(props.objectId))
  } catch {
    failed.value = true
  } finally {
    loading.value = false
  }
})

/** Run a change; a failure (offline, the server down) is said here and the page stays as it was. */
async function change(run: () => Promise<unknown>) {
  busy.value = true
  failed.value = false
  try {
    await run()
  } catch {
    failed.value = true
  } finally {
    busy.value = false
  }
}

const start = () => change(() => startShare(props.objectId))
/** Only for the link shown: one stopped meanwhile stays stopped (the dialog then shows it off). */
const setExpiry = (days: ShareExpiry) => {
  const code = share.value?.code
  if (code && days !== expiry.value) void change(() => changeExpiry(props.objectId, code, days))
}
async function stop() {
  const ok = await confirmDialog({ title: t('share.stopTitle'), message: t('share.stopMessage'), confirmLabel: t('share.stop'), danger: true })
  if (ok) await change(() => stopShare(props.objectId))
}
const toggle = () => (share.value ? stop() : start())

const expiryLabel = (days: ShareExpiry) => (days === 7 ? t('share.in7') : days === 30 ? t('share.in30') : t('share.never'))
const infoBox = 'mt-4 flex gap-2.5 rounded-lg border border-line bg-canvas px-3 py-2.5 text-ink-soft'
</script>

<template>
  <BottomSheet :label="t('share.title')" desktop="center" width="30rem" :aria-busy="busy || loading || undefined" data-share-dialog @close="emit('close')">
    <div class="px-4 pb-4 pt-3.5 max-md:px-2 max-md:pt-1" :class="bodyText">
      <h2 class="text-base font-semibold text-ink">{{ t('share.title') }}</h2>
      <p class="mt-1 text-ink-soft">{{ t('share.intro') }}</p>

      <button
        type="button"
        role="switch"
        :aria-checked="!!share"
        class="mt-4 flex w-full items-center gap-3 rounded-xl border border-line px-3 py-2.5 text-left hover:bg-hover disabled:opacity-60 max-md:min-h-12"
        :disabled="busy || loading"
        data-share-switch
        @click="toggle"
      >
        <AppIcon fallback="ph:globe" :size="18" :class="share ? 'text-accent' : 'text-ink-faint'" />
        <span class="min-w-0 flex-1 font-medium text-ink">{{ share ? t('share.switchOn') : t('share.switchOff') }}</span>
        <span class="relative h-6 w-10 shrink-0 rounded-full transition-colors" :class="share ? 'bg-accent' : 'bg-line-strong'" aria-hidden="true">
          <span class="absolute top-0.5 size-5 rounded-full bg-white shadow-sm transition-[left]" :class="share ? 'left-[1.125rem]' : 'left-0.5'" />
        </span>
      </button>

      <template v-if="share">
        <p class="mt-4 select-all break-all rounded-lg bg-hover px-3 py-2 font-mono leading-snug text-ink" :class="metaText" :aria-label="t('share.linkLabel')" data-share-link>{{ link }}</p>
        <div class="mt-3 flex flex-wrap gap-2">
          <button type="button" :class="mainButton" data-share-copy @click="copyShareLink(share.code)">
            <AppIcon fallback="ph:copy" :size="16" /> {{ t('share.copyLink') }}
          </button>
          <a :class="greyButton" :href="link" target="_blank" rel="noopener noreferrer" data-share-open>
            <AppIcon fallback="ph:arrow-square-out" :size="16" /> {{ t('share.openShared') }}
          </a>
        </div>

        <p id="share-expiry" class="mt-5 font-medium text-ink-faint" :class="metaText">{{ t('share.expiryLabel') }}</p>
        <div class="mt-1.5 flex flex-wrap rounded-lg bg-hover p-0.5" role="group" aria-labelledby="share-expiry" data-share-expiry>
          <button
            v-for="days in SHARE_EXPIRIES"
            :key="String(days)"
            type="button"
            class="min-h-9 flex-1 whitespace-nowrap rounded-md px-3 py-1 max-md:min-h-11 max-md:px-2"
            :class="expiry === days ? 'bg-surface font-medium text-ink shadow-sm' : 'text-ink-soft hover:text-ink'"
            :aria-pressed="expiry === days"
            :disabled="busy"
            :data-expiry="days ?? 'never'"
            @click="setExpiry(days)"
          >
            {{ expiryLabel(days) }}
          </button>
        </div>
        <p v-if="share.expiresAt" class="mt-1.5 text-ink-soft" :class="metaText" data-share-stops>{{ t('share.stopsOn', { date: shareDate(share.expiresAt) }) }}</p>
        <p :class="infoBox"><AppIcon fallback="ph:info" :size="16" class="mt-0.5 shrink-0 text-ink-faint" /> <span>{{ t('share.liveNote') }}<span class="mt-1 block" data-share-picture-note>{{ t('share.pictureNote') }}</span></span></p>
      </template>
      <p v-else :class="infoBox"><AppIcon fallback="ph:info" :size="16" class="mt-0.5 shrink-0 text-ink-faint" /> <span>{{ t('share.whatIsShared') }}</span></p>

      <p v-if="failed" class="mt-3 text-red-600 dark:text-red-400" role="alert" data-share-error>{{ t('share.needsServer') }}</p>

      <div class="mt-5 flex flex-wrap items-center gap-2">
        <button v-if="share" type="button" :class="deleteButton" :disabled="busy" data-share-stop @click="stop">{{ t('share.stop') }}</button>
        <button type="button" :class="greyButton" class="ml-auto" data-share-close @click="emit('close')">{{ t('common.close') }}</button>
      </div>
    </div>
  </BottomSheet>
</template>
