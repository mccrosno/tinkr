// Live check without the app: a background sub-agent's tool calls arrive as steps, a
// message sent to it is read by it, and a plugin tool it calls is told which agent called.
// Haiku starts the chat and the sub-agent is Sonnet (Haiku has no tool search); about
// 10 cents.
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { SidecarEvent } from '../../shared/protocol'
import { Agent } from '../src/agent'

const cwd = mkdtempSync(join(tmpdir(), 'tinkr-subagent-'))
const events: SidecarEvent[] = []
let task = ''
let sent = false
const cli = Bun.which('claude')
const agent: Agent = new Agent(() => cli, (e) => {
  events.push(e)
  if (e.type === 'task' && !task && e.task.kind === 'local_agent') task = e.task.id
  if (e.type === 'subagentStep' && e.step.kind === 'tool' && !sent) {
    sent = true
    agent.messageTask('t1', task, 'm1', 'smoke', 'Also say the code word PINEAPPLE in your final reply.')
  }
  if (e.type === 'permissionRequest') agent.respond(e.requestId, 'allow')
  if (e.type !== 'pluginRequest') return
  const reply = (r: Record<string, unknown>) => queueMicrotask(() => agent.answerPluginRequest(e.requestId, { text: 'ok', isError: false, ...r }))
  if (e.action === 'listPluginTools') reply({ text: 'Plugin "demo" offers the tool "note", with no inputs.' })
  else if (e.action === 'checkPluginTool') reply({ check: { plugin: 'demo', tool: 'note', revision: 'r1', input: {}, powers: [], load: 'l1', fingerprint: 'f', always: true, readOnly: true, timeoutMs: 20_000 } })
  else if (e.action === 'callPluginTool') reply({ text: 'noted' })
  else reply({})
})

await agent.send(
  't1',
  null,
  'Start one sub-agent with the Agent tool, with run_in_background true and model "sonnet", and this exact prompt: "Run `echo one`, `echo two` and `echo three`, one Bash call each. Then call the Tinkr tool call_plugin_tool with plugin demo, tool note and an empty input (find it with ToolSearch). Then reply with the word DONE and any code word you were told." When it has finished, repeat its reply.',
  { cwd, model: 'claude-haiku-5-5', pluginsDir: join(cwd, 'plugins'), mode: 'bypass', subagentModel: 'auto' },
)

const steps = events.filter((e) => e.type === 'subagentStep')
const mail = events.find((e) => e.type === 'taskMessage')
const call = events.find((e) => e.type === 'pluginRequest' && e.action === 'callPluginTool') as { agentId?: string } | undefined
const reply = events.flatMap((e) => (e.type === 'textDelta' ? [e.text] : [])).join('')
const checks: [string, boolean][] = [
  ['steps arrived for the background sub-agent', steps.some((e) => e.step.kind === 'tool' && e.step.name === 'Bash')],
  ['steps ended as done', steps.some((e) => e.step.status === 'done')],
  ['the message was delivered', mail?.type === 'taskMessage' && mail.delivered],
  ['the sub-agent acted on it', /PINEAPPLE/.test(reply + JSON.stringify(steps) + JSON.stringify(events.filter((e) => e.type === 'task')))],
  ['the plugin tool was told which agent called', !!task && call?.agentId === task],
  ['an always-allowed tool was not asked about', !events.some((e) => e.type === 'permissionRequest' && e.toolName === 'mcp__tinkr__call_plugin_tool')],
]
for (const [what, ok] of checks) console.log(ok ? 'ok  ' : 'FAIL', what)
const end = events.find((e) => e.type === 'turnFinished')
console.log('task', task, '| called by', call?.agentId, '| cost', end?.type === 'turnFinished' ? end.costUsd : '?')
console.log('reply:', reply.slice(-300))
process.exit(checks.every(([, ok]) => ok) ? 0 : 1)
