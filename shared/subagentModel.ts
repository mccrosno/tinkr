// Which model Claude's sub-agents run on (Settings > Chat). Read by the sidecar, which tells
// Claude to name it, and fills in the Agent tool's `model` if it doesn't, and by the app for
// the setting.

export const SUBAGENT_MODELS = ['auto', 'chat', 'haiku', 'sonnet', 'opus'] as const
export type SubagentModel = (typeof SUBAGENT_MODELS)[number]

/** The model to fill in when Claude names none; null leaves it to Claude Code. */
export function subagentModelFor(setting: SubagentModel, chatModel: string | undefined): string | null {
  if (setting === 'auto') return null
  if (setting !== 'chat') return setting
  return /haiku|sonnet|opus|fable/.exec(chatModel ?? '')?.[0] ?? null
}

/**
 * Claude is asked to name a chosen model itself: auto mode refuses a call whose input a hook
 * changed after reviewing it, so the hook's filling in costs a failed call there.
 */
export function subagentPrompt(setting: SubagentModel, chatModel?: string) {
  const model = subagentModelFor(setting, chatModel)
  return setting === 'auto'
    ? '- When you start a sub-agent, set its `model` by what a mistake would cost, never by its subject: "haiku" for simple work with nothing at stake; "sonnet" for ordinary work, however large or hard; "opus" only if a mistake would really matter (real users\' data, money, something live) and be hard to undo or notice. Leave `model` out only when you cannot tell. If a result is not good enough, try one model up, no higher than opus. A model the user asks for wins.'
    : model
      ? `- The user has chosen the model for sub-agents: set \`model\` to "${model}" every time you start one, unless their message asks for a different one.`
      : '- The user wants sub-agents on the same model as this chat: leave `model` out when you start one, unless their message asks for a particular model.'
}
