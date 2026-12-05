<script setup lang="ts">
// The Account section of Settings. Switching and logging out are confirmed, because
// they reach every use of Claude Code on this computer, not only Tinkr.
import { openUrl } from '@tauri-apps/plugin-opener'
import { computed, onMounted, ref, watch } from 'vue'
import { claudeUsageAction } from '../../chat/usageLinks'
import { useAccount } from '../../stores/account'
import { useChat } from '../../stores/chat'

const account = useAccount()
const chat = useChat()

const confirming = ref<'switch' | 'logout' | null>(null)
const code = ref('')

onMounted(() => void account.load())
// The agent may not have been up when the panel opened.
watch(
  () => chat.auth,
  (auth) => auth && void account.load(),
)

const expires = computed(() => {
  const date = new Date(account.details?.expiresAt ?? '')
  return Number.isNaN(date.getTime()) ? '' : date.toLocaleDateString(undefined, { dateStyle: 'medium' })
})
const plan = computed(() => {
  const name = account.details?.plan
  return name ? `Claude ${name.charAt(0).toUpperCase()}${name.slice(1)}` : ''
})
const facts = computed(() => [plan.value, account.details?.organization, expires.value && `login expires ${expires.value}`].filter(Boolean).join(' · '))

const more = computed(() => {
  const action = account.details?.loggedIn || account.details?.apiKeyInEnv ? claudeUsageAction(chat.auth) : null
  return action && 'url' in action ? action : null
})

function confirmed() {
  const what = confirming.value
  confirming.value = null
  if (what === 'switch') void account.switchAccount()
  else if (what === 'logout') void account.logOut()
}

function submitCode() {
  if (code.value.trim()) account.sendCode(code.value.trim())
  code.value = ''
}
</script>

<template>
  <div class="group account" data-testid="account">
    <!-- "setting" lets the Settings search find this. -->
    <div class="setting body">
      <strong>Claude</strong>
      <template v-if="account.busy === 'signingIn'">
        <strong>Waiting for your browser…</strong>
        <p>Approve the sign-in there. To use a different account, switch accounts on that page first.</p>
        <div v-if="account.url" class="actions">
          <button type="button" class="tk-button" @click="openUrl(account.url)">Open the sign-in page</button>
        </div>
        <form class="actions" @submit.prevent="submitCode">
          <input v-model="code" class="tk-input" placeholder="Paste a code, if the page shows one" aria-label="Sign-in code" />
          <button type="submit" class="tk-button">Send code</button>
          <button type="button" class="tk-button" data-testid="account-cancel" @click="account.cancel()">Cancel</button>
        </form>
      </template>

      <p v-else-if="account.busy" role="status">{{ account.busy === 'loggingOut' ? 'Logging out…' : 'Checking the account…' }}</p>

      <template v-else>
        <strong v-if="account.details?.loggedIn">{{ account.details.email ?? 'Signed in to Claude Code' }}</strong>
        <strong v-else-if="account.details">Not signed in to Claude Code</strong>
        <p v-if="account.details?.loggedIn && facts">{{ facts }}</p>
        <p v-if="account.details?.apiKeyInEnv" class="warn">ANTHROPIC_API_KEY is set, so Claude Code uses that key. Signing in or out here won't change which is used.</p>

        <div v-if="confirming" class="confirm" role="alert">
          <p>
            This logs Claude Code out on this computer, including in terminals and other apps that share its login.
            Plugins' background tasks that are running are stopped.
          </p>
          <div class="actions">
            <button type="button" class="tk-button primary" data-testid="account-confirm" @click="confirmed">{{ confirming === 'switch' ? 'Log out and switch' : 'Log out' }}</button>
            <button type="button" class="tk-button" @click="confirming = null">Keep this account</button>
          </div>
        </div>
        <div v-else class="actions">
          <button type="button" class="tk-button primary" data-testid="account-sign-in" :disabled="!!account.blocked" @click="account.signInAgain()">
            {{ account.details?.loggedIn ? 'Sign in again' : 'Sign in' }}
          </button>
          <template v-if="account.details?.loggedIn">
            <button type="button" class="tk-button" data-testid="account-switch" :disabled="!!account.blocked" @click="confirming = 'switch'">Switch account</button>
            <button type="button" class="tk-button" data-testid="account-log-out" :disabled="!!account.blocked" @click="confirming = 'logout'">Log out</button>
          </template>
          <button type="button" class="tk-button" @click="account.load()">Refresh</button>
        </div>
        <div v-if="more && !confirming" class="actions">
          <button type="button" class="tk-button" data-testid="account-usage" :title="more.hint" @click="openUrl(more.url)">{{ more.label }}</button>
        </div>
        <p v-if="account.blocked">{{ account.blocked }}</p>
      </template>

      <p v-if="account.error" class="warn" role="alert">{{ account.error }}</p>
    </div>
  </div>
</template>

<style scoped>
.body { display: flex; flex-direction: column; gap: 8px; padding: 12px; }
p { margin: 0; color: var(--tk-text-muted); }
.warn { color: var(--tk-warn); white-space: pre-wrap; }
.actions { display: flex; flex-wrap: wrap; gap: 6px; }
.actions input { flex: 1 1 160px; min-width: 0; }
.confirm { display: flex; flex-direction: column; gap: 8px; }
</style>
