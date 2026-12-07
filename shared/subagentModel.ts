// Which model Claude's sub-agents run on (Settings > Chat). Read by the sidecar, which tells
// Claude and fills in the Agent tool's `model`, and by the app for the setting.

export const SUBAGENT_MODELS = ['auto', 'chat', 'haiku', 'sonnet', 'opus'] as const
export type SubagentModel = (typeof SUBAGENT_MODELS)[number]

/** The model to fill in when Claude names none; null leaves it to Claude Code. */
export function subagentModelFor(setting: SubagentModel, chatModel: string | undefined): string | null {
  if (setting === 'auto') return null
  if (setting !== 'chat') return setting
  return /haiku|sonnet|opus|fable/.exec(chatModel ?? '')?.[0] ?? null
}

export const subagentPrompt = (setting: SubagentModel) =>
  setting === 'auto'
    ? '- When you start a sub-agent, set its `model` by what a mistake would cost, never by its subject: "haiku" for simple work with nothing at stake; "sonnet" for ordinary work, however large or hard; "opus" only if a mistake would really matter (real users\' data, money, something live) and be hard to undo or notice. Leave `model` out only when you cannot tell. If a result is not good enough, try one model up, no higher than opus. A model the user asks for wins.'
    : `- The user has chosen the model for sub-agents (${setting === 'chat' ? 'the same as this chat' : setting}): leave \`model\` out when you start one, unless their message asks for a particular model.`
