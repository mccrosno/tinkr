import { describe, expect, test } from 'bun:test'
import { MAIL_LIMITS, TaskMail, mailHooks } from '../src/taskMail'

const make = () => {
  const reports: [string, boolean][] = []
  const mail = new TaskMail((id, delivered) => reports.push([id, delivered]))
  const read: [string, string, string][] = []
  const hooks = mailHooks(mail, (...got) => read.push(got))
  const run = (hook_event_name: keyof typeof hooks, agent_id?: string) =>
    hooks[hook_event_name][0]!.hooks[0]!({ hook_event_name, agent_id } as never, undefined, { signal: new AbortController().signal }) as Promise<any>
  return { mail, reports, read, run }
}

describe('messages to sub-agents', () => {
  test('a message waits for the sub-agent’s next tool call, and only its own', async () => {
    const t = make()
    t.mail.send('a1', 'm1', 'reports', 'stop after step 2')
    expect(await t.run('PostToolUse')).toEqual({})
    expect(await t.run('PostToolUse', 'a2')).toEqual({})
    const out = await t.run('PostToolUse', 'a1')
    expect(out.hookSpecificOutput.hookEventName).toBe('PostToolUse')
    expect(out.hookSpecificOutput.additionalContext).toContain('stop after step 2')
    expect(out.hookSpecificOutput.additionalContext).toContain('plugin "reports"')
    expect(t.reports).toEqual([['m1', true]])
    expect(t.read).toEqual([['a1', 'reports', 'stop after step 2']])
    expect(await t.run('PostToolUse', 'a1')).toEqual({})
  })

  test('a failed call hands it over too, and a sub-agent about to stop carries on with it', async () => {
    const t = make()
    t.mail.send('a1', 'm1', 'p', 'one')
    expect((await t.run('PostToolUseFailure', 'a1')).hookSpecificOutput.additionalContext).toContain('one')
    t.mail.send('a1', 'm2', 'p', 'two')
    const out = await t.run('SubagentStop', 'a1')
    expect(out.decision).toBe('block')
    expect(out.reason).toContain('two')
    expect(await t.run('SubagentStop', 'a1')).toEqual({})
  })

  test('what never reached a sub-agent is reported when it ends or the turn does', () => {
    const t = make()
    t.mail.send('a1', 'm1', 'p', 'one')
    t.mail.send('a2', 'm2', 'p', 'two')
    t.mail.end('a1')
    t.mail.close()
    expect(t.reports).toEqual([['m1', false], ['m2', false]])
  })

  test('empty, too long and too many messages are refused at once', () => {
    const t = make()
    t.mail.send('a1', 'empty', 'p', '  ')
    t.mail.send('a1', 'long', 'p', 'x'.repeat(MAIL_LIMITS.text + 1))
    for (let i = 0; i <= MAIL_LIMITS.waiting; i++) t.mail.send('a1', `m${i}`, 'p', 'hi')
    expect(t.reports).toEqual([['empty', false], ['long', false], [`m${MAIL_LIMITS.waiting}`, false]])
  })
})
