// Live check without the app: one short turn with each installed ACP agent, asking it to
// create a file and refusing every permission request. It shows whether the agent asks
// before writing in Tinkr's manual mode. Uses a little of each agent's allowance.
//   bun sidecar/scripts/acp-smoke.ts [codex|opencode|grok|gemini] [model]
// CHECK=command asks for a shell command instead, to see that those are asked about too.

import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { SidecarEvent } from '../../shared/protocol'
import { ACP_AGENTS, realEnv, spawnAgent, type AcpAgentId } from '../src/acp/agents'
import { startAcpTurn } from '../src/acp/turn'

const [only, model] = process.argv.slice(2)
// With CHECK=command, a shell command is asked for instead of a file edit.
const command_check = process.env.CHECK === 'command'
const request = command_check
  ? 'Use your shell tool to run exactly this command: echo hi > hello.txt  Do not use a file editing tool. Then reply with one short sentence.'
  : 'Create a file named hello.txt containing the word hi. Then reply with one short sentence.'

for (const agent of Object.values(ACP_AGENTS)) {
  if (only && agent.id !== (only as AcpAgentId)) continue
  const command = agent.command(realEnv())
  if (!command) {
    console.log(`${agent.label}: not installed`)
    continue
  }
  agent.prepare?.(realEnv())
  const cwd = mkdtempSync(join(tmpdir(), 'tinkr-acp-'))
  const seen: Record<string, number> = {}
  let text = ''
  const turn = startAcpTurn(
    { turnId: 't', sessionId: null, cwd, model, mode: 'default', text: request, grokHooks: agent.grokHooks },
    spawnAgent(command, cwd, { ...(process.env.NO_ASK_FIRST ? {} : agent.askFirst), ...agent.apart }),
    (e: SidecarEvent) => {
      seen[e.type] = (seen[e.type] ?? 0) + 1
      if (e.type === 'textDelta') text += e.text
      if (e.type === 'turnStarted') console.log(`${agent.label}: model ${e.model}`)
      if (e.type === 'toolUse') console.log(`  tool ${e.name}: ${e.summary}`)
      if (e.type === 'permissionRequest') {
        console.log(`  asked: ${e.summary}`)
        turn.respond(e.requestId, 'deny')
      }
      if (e.type === 'turnFinished') console.log(`  ${e.outcome} in ${e.durationMs} ms ${e.message ?? ''}`)
    },
  )
  const timeout = setTimeout(() => turn.abort(), 120_000)
  await turn.done
  clearTimeout(timeout)
  console.log(`  events: ${JSON.stringify(seen)}`)
  console.log(`  reply: ${text.trim().slice(0, 300)}`)
  console.log(`  FILE WRITTEN DESPITE REFUSAL OR WITHOUT ASKING: ${existsSync(join(cwd, 'hello.txt'))}`)
  try {
    rmSync(cwd, { recursive: true, force: true })
  } catch {
    /* the agent may still be letting go of the folder */
  }
}
process.exit(0)
