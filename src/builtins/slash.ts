// Tinkr's own slash commands (the "core" plugin registers them). They run in the app and
// are never sent to Claude: /model changes the picker, /usage asks Claude Code for the
// account's limits, /btw asks a side question of a copy of the chat, and so on. Claude
// Code's skills and commands (/compact, /review, ...) come from the CLI's own list, and
// panels are commands automatically (see stores/slash.ts).

import { copyText, replyTexts } from '../chat/copy'
import { formatHelp, formatModels, formatUsage } from '../chat/slashOutput'
import type { ChatMode, EffortLevel } from '../agent/types'
import type { TinkrApi } from '../plugins/api'
import { CHAT_MODES, useChat } from '../stores/chat'
import { useLayout } from '../stores/layout'
import { useSlash } from '../stores/slash'

const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e))

const MODE_WORDS: Record<string, ChatMode> = { manual: 'default', default: 'default', plan: 'plan', auto: 'auto' }

export function registerSlashCommands(api: TinkrApi) {
  const chat = useChat()
  const layout = useLayout()
  const define = api.slashCommands.register

  define({
    name: 'clear',
    aliases: ['new', 'reset'],
    description: 'Start a new chat (this one stays in the Chats list)',
    run() {
      chat.newChat()
      layout.show('chat')
    },
  })

  define({
    name: 'model',
    argumentHint: '[name]',
    description: 'Show or change the model',
    run(args, { reply }) {
      if (!args) return reply(formatModels(chat.models, chat.model))
      const wanted = args.toLowerCase()
      const exact = chat.models.find((m) => m.value.toLowerCase() === wanted || m.displayName.toLowerCase() === wanted)
      const partial = chat.models.filter((m) => m.value.toLowerCase().includes(wanted) || m.displayName.toLowerCase().includes(wanted))
      const found = exact ?? (partial.length === 1 ? partial[0] : null)
      if (!found) return reply(partial.length ? `More than one model matches "${args}". Be more specific.\n\n${formatModels(chat.models, chat.model)}` : `No model matches "${args}".\n\n${formatModels(chat.models, chat.model)}`)
      chat.setModel(found.value)
      reply(`Model: **${found.displayName}**, from the next message on.`)
    },
  })

  define({
    name: 'effort',
    argumentHint: '[low|medium|high|xhigh|max|default]',
    description: 'Show or change how much Claude thinks',
    run(args, { reply }) {
      if (!chat.effortLevels.length) return reply("The picked model has no effort setting.")
      const current = chat.effectiveEffort ?? 'default'
      if (!args) return reply(`Effort: **${current}**. Choose from ${chat.effortLevels.map((l) => `\`${l}\``).join(', ')}, or \`default\`.`)
      const wanted = args.toLowerCase()
      if (wanted === 'default' || wanted === 'auto') {
        chat.setEffort(null)
        return reply("Effort: **default** (the model's own).")
      }
      const level = chat.effortLevels.find((l) => l === wanted)
      if (!level) return reply(`"${args}" isn't an effort level for this model. Choose from ${chat.effortLevels.join(', ')}, or default.`)
      chat.setEffort(level as EffortLevel)
      reply(`Effort: **${level}**, from the next message on.`)
    },
  })

  define({
    name: 'mode',
    argumentHint: '[manual|plan|auto]',
    description: 'Show or change how much Claude may do without asking',
    async run(args, { reply }) {
      const label = (m: ChatMode) => CHAT_MODES.find((x) => x.value === m)!.label
      if (!args) return reply(`Mode: **${label(chat.mode)}**. ${CHAT_MODES.find((m) => m.value === chat.mode)!.description}\n\nChange it with \`/mode manual\`, \`/mode plan\` or \`/mode auto\`.`)
      const next = MODE_WORDS[args.toLowerCase()]
      if (!next) return reply(`"${args}" isn't a mode. Choose manual, plan or auto.`)
      if (next === 'auto' && !chat.autoAvailable) return reply("Auto mode isn't available on this model.")
      await chat.setMode(next)
      reply(`Mode: **${label(next)}**.`)
    },
  })

  define({
    name: 'plan',
    argumentHint: '[what to plan]',
    description: 'Switch to plan mode; with text, start planning it',
    async run(args) {
      await chat.setMode('plan')
      if (args) await chat.send(args)
    },
  })

  define({
    name: 'btw',
    argumentHint: '<question>',
    description: "Ask a quick side question; it isn't added to the chat and doesn't wait for Claude",
    async run(args, { reply }) {
      if (!args) return reply('Ask something after it: `/btw <question>`. It is answered from a copy of this chat and never added to it.')
      const message = chat.addLocal('', `/btw ${args}`, true)
      try {
        message.text = await chat.askSide(args)
      } catch (e) {
        message.text = `Couldn't answer that: ${errorText(e)}`
      } finally {
        message.pending = false
      }
    },
  })

  define({
    name: 'usage',
    aliases: ['cost', 'stats'],
    description: "Show your plan's usage limits and this chat's estimated cost",
    async run(_args, { reply }) {
      const cost = chat.messages.reduce((sum, m) => sum + (m.done?.costUsd ?? 0), 0)
      try {
        reply(formatUsage(await chat.usage(), cost > 0 ? cost : null))
      } catch (e) {
        // The limits are the part that needs Claude Code; the chat's own cost is still known.
        reply(`Couldn't read the plan limits: ${errorText(e)}${cost > 0 ? `\n\nThis chat so far: about $${cost.toFixed(4)} (an estimate).` : ''}`)
      }
    },
  })

  define({
    name: 'status',
    description: 'Show the model, mode, folder and login this chat uses',
    run(_args, { reply }) {
      const login = chat.auth?.state === 'subscription' ? `subscription (${chat.auth.plan})` : chat.auth?.state === 'apiKey' ? 'API key' : (chat.auth?.state ?? 'unknown')
      const lines = [
        `- **Model:** ${chat.modelOption?.displayName ?? chat.model}`,
        `- **Effort:** ${chat.effectiveEffort ?? 'default'}`,
        `- **Mode:** ${CHAT_MODES.find((m) => m.value === chat.mode)!.label}`,
        `- **Folder:** ${chat.projectRoot ?? 'none (a chat without a folder)'}`,
        `- **Login:** ${login}`,
        `- **Claude Code:** ${chat.cli?.state === 'ok' ? chat.cli.version : (chat.cli?.state ?? 'checking')}`,
        `- **Chat id:** ${chat.sessionId ?? 'not started yet'}`,
      ]
      reply(lines.join('\n'))
    },
  })

  define({ name: 'help', aliases: ['commands'], description: 'List every slash command', run: (_args, { reply }) => reply(formatHelp(useSlash().entries)) })

  define({ name: 'agents', description: 'Open the Tasks panel: sub-agents and background tasks', run: () => layout.show('tasks') })
  define({ name: 'resume', description: 'Open the Chats list to pick up an earlier chat', run: () => layout.show('chats') })
  define({ name: 'stop', description: "Stop Claude's current turn", run: () => chat.stop() })

  define({
    name: 'copy',
    description: "Copy Claude's last reply",
    async run(_args, { reply }) {
      const last = [...replyTexts(chat.messages, chat.activeTurnId).values()].at(-1)
      if (!last) return reply('There is no finished reply to copy yet.')
      reply((await copyText(last)) ? "Copied Claude's last reply." : "The clipboard wouldn't take it.")
    },
  })

  define({
    name: 'rename',
    argumentHint: '<title>',
    description: 'Rename this chat',
    async run(args, { reply }) {
      if (!args) return reply('Give it a title: `/rename <title>`.')
      if (!chat.sessionId) return reply('Send a message first: a chat has no name to change until it has started.')
      await chat.renameChat(chat.sessionId, args)
      reply(`Renamed to “${args}”.`)
    },
  })

  define({ name: 'folder', aliases: ['open'], argumentHint: '[path]', description: 'Open a folder (without a path, pick one)', run: (args) => api.commands.execute('workspace.openFolder', args || undefined) })
  define({ name: 'reload-plugins', description: 'Reload every plugin on disk', run: () => api.commands.execute('plugins.reloadAll') })
}
