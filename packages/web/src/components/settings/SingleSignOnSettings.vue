<script setup lang="ts">
// Single Sign-On: connect your account to the server's identity provider (OpenID Connect, docs/accounts.md)
// to sign in without the password, or disconnect it. Shown only when the server has a provider.
// The server sends people back here with ?oidc=connected|taken|failed after the round trip.
import { computed, onMounted, ref } from 'vue'
import { authApi } from '../../lib/api.ts'
import { deleteButton, greyButton } from '../../lib/buttons.ts'
import { t } from '../../lib/i18n.ts'
import { confirmDialog } from '../../lib/overlays.ts'
import { loadSso, sso, takeFlag } from '../../lib/sso.ts'
import SettingsSection from './SettingsSection.vue'
import { errorText } from './styles.ts'

const provider = computed(() => (sso.value?.enabled ? sso.value : null))
const name = computed(() => provider.value?.displayName ?? '')
// The session and the provider's return must be on the same site, so connecting needs the public address.
const atPublicUrl = computed(() => !!provider.value && location.origin === new URL(provider.value.publicUrl).origin)
const publicLink = computed(() => `${provider.value?.publicUrl ?? ''}/settings#oidc`)
// The address is a link inside the sentence: the translation keeps its own word order around it.
const ADDRESS = '\u0001'
const openAt = computed(() => t('settings.sso.openAt', { address: ADDRESS }).split(ADDRESS))

const result = ref<'connected' | 'taken' | 'failed' | ''>('')
const error = ref('')
const busy = ref(false)

onMounted(() => {
  const flag = takeFlag('oidc')
  if (flag === 'connected' || flag === 'taken' || flag === 'failed') result.value = flag
})

async function connect() {
  busy.value = true
  error.value = ''
  result.value = ''
  try {
    location.assign((await authApi.oidcLink()).url)
  } catch (failure) {
    error.value = (failure as Error).message
    busy.value = false
  }
}

async function disconnect() {
  const ok = await confirmDialog({
    title: t('settings.sso.disconnectTitle', { name: name.value }),
    message: t('settings.sso.disconnectMessage', { name: name.value }),
    confirmLabel: t('settings.sso.disconnect'),
    danger: true,
  })
  if (!ok) return
  busy.value = true
  error.value = ''
  result.value = ''
  try {
    await authApi.oidcUnlink()
    await loadSso()
  } catch (failure) {
    error.value = (failure as Error).message
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <SettingsSection v-if="provider" id="oidc" :title="t('settings.section.sso')" :description="t('settings.sso.description', { name })">
    <div class="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 rounded-xl border border-line px-3 py-2 text-sm">
      <div class="min-w-0 flex-1 basis-48 break-words">{{ t(provider.linked ? 'settings.sso.rowConnected' : 'settings.sso.rowNotConnected', { name }) }}</div>
      <button v-if="provider.linked" :class="deleteButton" class="max-w-full whitespace-normal! text-center" :disabled="busy" @click="disconnect">{{ t('settings.sso.disconnect') }}</button>
      <button v-else-if="atPublicUrl" :class="greyButton" class="max-w-full whitespace-normal! text-center" :disabled="busy" @click="connect">{{ t('settings.sso.connect', { name }) }}</button>
      <p v-else class="basis-full text-ink-soft">
        {{ openAt[0] }}<a :href="publicLink" class="break-all text-accent hover:underline">{{ provider.publicUrl }}</a>{{ openAt[1] }}
      </p>
    </div>
    <p v-if="result === 'connected'" role="status" class="mt-3 text-sm text-ink-soft">{{ t('settings.sso.connected', { name }) }}</p>
    <p v-else-if="result" :class="errorText" class="mt-3" role="alert">{{ t(result === 'taken' ? 'settings.sso.taken' : 'settings.sso.failed', { name }) }}</p>
    <p v-if="error" :class="errorText" class="mt-3" role="alert">{{ error }}</p>
  </SettingsSection>
</template>
