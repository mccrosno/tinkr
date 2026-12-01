<script setup lang="ts">
// The Tasks panel: the background tasks and sub-agents of the chat on screen. Each row
// shows what it is, how it's going and its numbers; clicking one "peeks" into it: its
// prompt, and a sub-agent's steps (the tools it called and what it said), live.
import { computed, onBeforeUnmount, ref } from 'vue'
import { formatDuration, formatTokens, isLive, statusLabel, taskKind, taskTitle } from '../chat/tasks'
import { useChat } from '../stores/chat'
import AppIcon from './AppIcon.vue'

const chat = useChat()

/** The task being looked at (its id), or null for the list. */
const peeked = ref<string | null>(null)
const now = ref(Date.now())
const timer = setInterval(() => (now.value = Date.now()), 1000)
onBeforeUnmount(() => clearInterval(timer))

// Running ones first, then the rest with the newest on top.
const sorted = computed(() =>
  chat.tasks.slice().sort((a, b) => Number(isLive(b)) - Number(isLive(a)) || b.startedAt - a.startedAt),
)
const task = computed(() => chat.tasks.find((t) => t.id === peeked.value) ?? null)
const steps = computed(() => chat.stepsOf(task.value?.toolUseId))

const took = (t: (typeof chat.tasks)[number]) => formatDuration((t.endedAt ?? now.value) - t.startedAt)
const numbers = (t: (typeof chat.tasks)[number]) =>
  [took(t), t.toolUses ? `${t.toolUses} tool ${t.toolUses === 1 ? 'call' : 'calls'}` : null, t.tokens ? formatTokens(t.tokens) : null].filter(Boolean).join(' · ')
/** Only a turn that is still running can stop one of its tasks. */
const canStop = (t: (typeof chat.tasks)[number]) => isLive(t) && chat.busy
</script>

<template>
  <section class="tasks" data-tk-part="tasks" data-testid="tasks">
    <template v-if="task">
      <header class="bar">
        <button class="tk-button" data-testid="tasks-back" @click="peeked = null">‹ All tasks</button>
        <span class="spacer" />
        <button v-if="canStop(task)" class="tk-button" @click="chat.stopTask(task.id)">Stop</button>
      </header>
      <div class="detail">
        <h2>{{ taskTitle(task) }}</h2>
        <p class="meta">
          {{ taskKind(task) }} · <span :class="['state', task.status]">{{ statusLabel(task) }}</span> · {{ numbers(task) }}
          <template v-if="!task.background && isLive(task)"> · Claude is waiting for it</template>
        </p>
        <p v-if="task.summary" class="summary">{{ task.summary }}</p>
        <p v-if="task.error" class="error">{{ task.error }}</p>
        <details v-if="task.prompt" class="prompt">
          <summary>What it was asked</summary>
          <pre>{{ task.prompt }}</pre>
        </details>
        <h3>What it did</h3>
        <ol v-if="steps.length" class="steps">
          <li v-for="s in steps" :key="s.id" :class="[s.kind, s.status]">
            <template v-if="s.kind === 'tool'">
              <span class="dot" aria-hidden="true" />
              <span class="name">{{ s.name }}</span>
              <span class="what">{{ s.summary }}</span>
            </template>
            <template v-else>
              <span class="said">{{ s.summary }}</span>
            </template>
          </li>
        </ol>
        <p v-else class="empty">
          {{ task.toolUseId ? 'Nothing yet.' : "This kind of task doesn't report steps." }}
          <template v-if="task.kind !== 'local_agent' && !task.agentType"> Its result comes back to Claude when it ends.</template>
        </p>
      </div>
    </template>

    <template v-else>
      <ul v-if="sorted.length" class="list">
        <li v-for="t in sorted" :key="t.id" :data-task="t.id" :class="t.status">
          <button class="row" @click="peeked = t.id">
            <span class="dot" aria-hidden="true" />
            <span class="main">
              <span class="title">{{ taskTitle(t) }}</span>
              <span class="sub">{{ taskKind(t) }} · {{ statusLabel(t) }} · {{ numbers(t) }}</span>
              <span v-if="isLive(t) && (t.summary || t.lastTool)" class="doing">{{ t.summary || `Using ${t.lastTool}` }}</span>
            </span>
            <AppIcon :icon="{ path: 'M9 6l6 6-6 6' }" :size="14" />
          </button>
          <button v-if="canStop(t)" class="tk-button stop" @click="chat.stopTask(t.id)">Stop</button>
        </li>
      </ul>
      <p v-else class="empty pad">
        No tasks yet. When Claude starts a sub-agent or runs a command in the background, it shows up here, and you can look
        inside it as it works.
      </p>
    </template>
  </section>
</template>

<style scoped>
.tasks { flex: 1; min-height: 0; min-width: 0; display: flex; flex-direction: column; overflow-y: auto; font-size: 13px; }
.bar { display: flex; align-items: center; gap: 8px; padding: 6px 8px; }
.spacer { flex: 1; }
.list { list-style: none; margin: 0; padding: 4px; display: flex; flex-direction: column; gap: 2px; }
.list li { display: flex; align-items: center; gap: 4px; min-width: 0; border-radius: var(--tk-radius-sm); }
.list li:hover { background: var(--tk-surface-2); }
.row { flex: 1; min-width: 0; display: flex; align-items: center; gap: 8px; padding: 6px 8px; border: 0; background: none; color: inherit; text-align: left; font-size: inherit; }
.main { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 1px; }
.title { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--tk-text); }
.sub, .doing { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 12px; color: var(--tk-text-muted); }
.doing { font-style: italic; }
.dot { flex: none; width: 8px; height: 8px; border-radius: 50%; background: var(--tk-text-muted); }
li.running .dot, li.paused .dot { background: var(--tk-accent); animation: pulse 1s ease-in-out infinite alternate; }
li.completed .dot { background: var(--tk-ok); }
li.failed .dot { background: var(--tk-danger); }
.stop { flex: none; margin-right: 6px; }
.detail { padding: 0 12px 16px; min-width: 0; }
.detail h2 { margin: 4px 0; font-size: 15px; overflow-wrap: anywhere; }
.detail h3 { margin: 14px 0 6px; font-size: 12px; text-transform: uppercase; letter-spacing: 0.04em; color: var(--tk-text-muted); }
.meta, .summary { margin: 2px 0; color: var(--tk-text-muted); }
.state.running { color: var(--tk-accent); }
.state.completed { color: var(--tk-ok); }
.state.failed { color: var(--tk-danger); }
.error { color: var(--tk-danger); }
.prompt { margin-top: 8px; }
.prompt summary { cursor: pointer; color: var(--tk-text-muted); }
.prompt pre { white-space: pre-wrap; overflow-wrap: anywhere; background: var(--tk-code-bg); border-radius: var(--tk-radius-sm); padding: 8px; font-size: 12px; max-height: 240px; overflow: auto; }
.steps { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 4px; }
.steps li { display: flex; align-items: baseline; gap: 8px; min-width: 0; }
.steps li.tool { font-size: 12.5px; color: var(--tk-text-muted); }
.steps li.tool .dot { width: 6px; height: 6px; background: var(--tk-ok); }
.steps li.tool.running .dot { background: var(--tk-accent); animation: pulse 1s ease-in-out infinite alternate; }
.steps li.tool.error .dot { background: var(--tk-danger); }
.steps .name { color: var(--tk-text); }
.steps .what { font-family: var(--tk-font-mono); font-size: 12px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.steps li.text { padding: 4px 8px; border-left: 2px solid var(--tk-border); color: var(--tk-text); white-space: pre-wrap; overflow-wrap: anywhere; }
.empty { color: var(--tk-text-muted); }
.pad { padding: 12px; }
@keyframes pulse { to { opacity: 0.3; } }
</style>
