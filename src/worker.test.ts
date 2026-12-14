// Runs the hooks and commands as Orca would, against real folders on disk.
import { afterEach, assert, mockHost, mountWorker, test } from 'orca/testing'
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import * as main from './worker'
import { handleRpc } from './mcp'
import { intakeTools, mcpInstructions } from './agent-mcp'
import { createRoleRegistry } from './factory/roles'
import { DEFAULTS } from './settings'

import { shellQuote, splitPrompt } from './command'

main.runtime.mcpPort = 0
main.runtime.now = () => Date.UTC(2026, 11, 14, 12, 0, 0)

const CAPS = ['workspace:read', 'agent:launch', 'settings:own', 'storage:own', 'notifications:show', 'agent:read']
const HOOKS = ['agent.launch.before', 'agent.prompt.before']
const COMMANDS = ['intake.project', 'intake.feature', 'intake.status']

let counter = 0
const created: string[] = []
afterEach(() => {
  for (const dir of created.splice(0)) rmSync(dir, { recursive: true, force: true })
  rmSync(join(tmpdir(), 'orca-intake-factory', 'identity_wt2_local_intake-factory-test'), { recursive: true, force: true })
})
const folder = (files: Record<string, string>): string => {
  const dir = join(tmpdir(), `intake-factory-test-${Date.now()}-${counter++}`)
  created.push(dir)
  mkdirSync(dir, { recursive: true })
  for (const [name, text] of Object.entries(files)) writeFileSync(join(dir, name), text, 'utf8')
  return dir
}

// Real Orca ids: workspace.list rows use `identity:…`, hooks and readContext `<projectId>::<path>`.
let hookWorkspaceId = ''
const LIST_ID = 'identity:wt2:local:intake-factory-test'

const mount = (path: string, settings: Record<string, unknown> = {}, hostId = 'local') => {
  hookWorkspaceId = `p1::${path}`
  return mountWorker(main, {
    hooks: HOOKS,
    commands: COMMANDS,
    host: mockHost({
      capabilities: CAPS,
      settings: settings as never,
      results: {
        'workspace.list': {
          workspaces: [{ id: LIST_ID, kind: 'worktree', name: 'app', project: 'app', projectId: 'p1', path, branch: 'main', hostId }],
          truncated: false
        },
        'workspace.readContext': { workspaceId: hookWorkspaceId, branch: 'main', displayName: 'app', terminals: [] },
        'agent.launch': { terminalId: 't9' },
        'agents.list': { agents: [] }
      }
    })
  })
}

/** A launch as Orca sends it: flags, then the launch prompt (if any) after `'--'`. */
const launch = (agent: string, terminalId = 't1', launchPrompt?: string) => ({
  agent,
  workspaceId: hookWorkspaceId,
  workspaceKind: 'worktree' as const,
  terminalId,
  command: `${agent} '--dangerously-skip-permissions'${launchPrompt === undefined ? '' : ` '--' ${shellQuote(launchPrompt)}`}`,
  env: {}
})

const prompt = (text: string, terminalId = 't1', inputKind: 'launch' | 'orchestration' | 'driving' = 'launch') => ({
  agent: 'codex',
  terminalId,
  prompt: text,
  inputKind
})

const protocolFile = (command: string): string => {
  const match = /^\S+ --append-system-prompt "\$\(cat '([^']+)'\)" /.exec(command)
  assert.ok(match, `command has the protocol flag: ${command}`)
  return readFileSync(match![1], 'utf8')
}

test('a Claude launch in an empty repo gets the protocol, marked as a new project', async () => {
  const worker = await mount(folder({ 'README.md': '# app', '.gitignore': 'node_modules' }))
  const decision = await worker.hooks.fire('agent.launch.before', launch('claude'))
  assert.equal(decision.kind, 'continue')
  if (decision.kind !== 'continue') return
  const text = protocolFile(decision.event.command)
  assert.match(text, /This workspace is a \*\*new, empty project\*\*/)
  assert.match(text, /\*\*Project goals and scope\*\*/)
  assert.match(text, /\*\*Feature scope\*\*/)
  await worker.deactivate()
})

test('the protocol names the detected stack and its packs', async () => {
  const composer = JSON.stringify({ require: { 'laravel/framework': '^11.0' }, 'require-dev': { 'pestphp/pest': '^3' } })
  const worker = await mount(folder({ 'composer.json': composer, artisan: '' }))
  const decision = await worker.hooks.fire('agent.launch.before', launch('claude'))
  if (decision.kind !== 'continue') return assert.fail('launch was denied')
  const text = protocolFile(decision.event.command)
  assert.match(text, /- framework: Laravel/)
  assert.match(text, /- testing: Pest/)
  assert.match(text, /\*\*Laravel\*\*/)
  assert.ok(!text.includes('new, empty project'))
  await worker.deactivate()
})

test('other agents launch unchanged; disabled plugin launches Claude unchanged', async () => {
  const path = folder({})
  const worker = await mount(path)
  assert.deepEqual(await worker.hooks.fire('agent.launch.before', launch('codex')), { kind: 'continue', event: launch('codex') })
  await worker.deactivate()
  const off = await mount(path, { enabled: false })
  assert.deepEqual(await off.hooks.fire('agent.launch.before', launch('claude')), { kind: 'continue', event: launch('claude') })
  await off.deactivate()
})

/** The kit file a rewritten prompt points at, read back from disk. */
const pointedFile = (text: string): string => {
  const match = /read (\S+\.md) and follow it/.exec(text)
  assert.ok(match, `prompt points at a kit file: ${text}`)
  return readFileSync(match![1], 'utf8')
}

const rewritten = async (decision: { kind: string; event?: { prompt: string } }) => {
  assert.equal(decision.kind, 'continue')
  return decision.event!.prompt
}

test('a feature launch prompt for a non-Claude agent points at the feature brief', async () => {
  const worker = await mount(folder({ 'package.json': JSON.stringify({ dependencies: { react: '19' } }) }), { decisionLog: 'docs/intake' })
  await worker.hooks.fire('agent.launch.before', launch('codex', 't2'))
  const text = await rewritten(await worker.hooks.fire('agent.prompt.before', prompt('Add a CSV export button to the reports page', 't2')))
  assert.match(text, /^Add a CSV export button to the reports page\n\n\(Intake Factory: this is a feature request\. Before you act, read /)
  assert.match(text, /then deliver through the pipeline it describes\.\)$/)
  const file = pointedFile(text)
  assert.match(file, /^# Feature intake \(Intake Factory\)/)
  assert.match(file, /- framework: React/)
  assert.match(file, /\*\*Frontend\*\*/)
  assert.match(file, /`docs\/intake`/)
  assert.match(file, /## Delivery pipeline: you are the conductor/)
  await worker.deactivate()
})

test('a Claude session that has the protocol gets a one-line reminder', async () => {
  const worker = await mount(folder({}))
  await worker.hooks.fire('agent.launch.before', launch('claude', 't3'))
  assert.equal(
    await rewritten(await worker.hooks.fire('agent.prompt.before', prompt('Set up a new project for our booking API', 't3'))),
    'Set up a new project for our booking API\n\n(Intake Factory: this is a project setup request. Run the project intake from your instructions: analyse, ask, wait for answers, then deliver through the pipeline.)'
  )
  await worker.deactivate()
})

test('the session protocol carries the pipeline and tells workers they are not the conductor', async () => {
  const worker = await mount(folder({ 'go.mod': 'module x' }))
  const decision = await worker.hooks.fire('agent.launch.before', launch('claude'))
  if (decision.kind !== 'continue') return assert.fail('launch was denied')
  const text = protocolFile(decision.event.command)
  assert.match(text, /## Delivery pipeline: you are the conductor/)
  assert.match(text, /\*\*You are a worker, not the conductor,\*\*/)
  await worker.deactivate()
  const off = await mount(folder({}), { pipeline: 'off' })
  const plain = await off.hooks.fire('agent.launch.before', launch('claude'))
  if (plain.kind !== 'continue') return assert.fail('launch was denied')
  assert.ok(!protocolFile(plain.event.command).includes('Delivery pipeline'))
  await off.deactivate()
})

test('a terminal the worker never saw launch is found through the focused workspace', async () => {
  const worker = await mount(folder({ 'go.mod': 'module x' }))
  worker.host.respond('workspace.readContext', { workspaceId: hookWorkspaceId, branch: 'main', displayName: 'app', terminals: [{ id: 't7' }] })
  const text = await rewritten(await worker.hooks.fire('agent.prompt.before', prompt('Add a health check endpoint', 't7')))
  assert.match(pointedFile(text), /- language: Go/)
  await worker.deactivate()
})

test('a prompt whose workspace is unknown or remote gets the brief inline', async () => {
  const worker = await mount(folder({}))
  const text = await rewritten(await worker.hooks.fire('agent.prompt.before', prompt('Add a health check endpoint', 't8')))
  assert.match(text, /^# Feature intake \(Intake Factory\)/)
  assert.match(text, /## Request\n\nAdd a health check endpoint/)
  await worker.deactivate()
})

const LANE_SPEC = '[intake-factory role=lane run=run_7 lane=api board="/repo x/.intake-factory/invites/board.md"]\nBuild the invites API.'

test('a tagged dispatch gets its role protocol once, with the board path', async () => {
  const worker = await mount(folder({}))
  const dispatch = prompt(`Task t1 Dispatch d1\n${LANE_SPEC}`, 't4', 'orchestration')
  const text = await rewritten(await worker.hooks.fire('agent.prompt.before', dispatch))
  assert.match(text, /^Task t1 Dispatch d1\n\[intake-factory role=lane/)
  assert.match(text, /# Intake Factory role protocol: lane `api`/)
  assert.match(text, /`\/repo x\/\.intake-factory\/invites\/board\.md`/)
  assert.match(text, /orca orchestration send --type handoff --subject "contract: <name>"/)
  const again = prompt(text, 't4', 'orchestration')
  assert.deepEqual(await worker.hooks.fire('agent.prompt.before', again), { kind: 'continue', event: again })
  await worker.deactivate()
})

test('a tagged spec that arrives as a launch prompt is a worker, never an intake', async () => {
  const worker = await mount(folder({}))
  const text = await rewritten(await worker.hooks.fire('agent.prompt.before', prompt(`Add a feature.\n${LANE_SPEC}`)))
  assert.ok(!text.includes('Feature intake'))
  assert.match(text, /# Intake Factory role protocol: lane `api`/)
  await worker.deactivate()
})

test('untagged dispatches, opt-outs, plain questions and conductor briefs pass unchanged', async () => {
  const worker = await mount(folder({}))
  await worker.command('intake.feature')
  const [launched] = worker.host.callsOf('agent.launch') as { prompt: string }[]
  const conductorBrief = pointedFileFromCommand(launched.prompt)
  for (const p of [
    prompt('Add a CSV export feature', 't1', 'orchestration'),
    prompt('Add a CSV export feature [no-intake]'),
    prompt('Why does the login test fail?'),
    prompt(conductorBrief, 't1', 'orchestration')
  ])
    assert.deepEqual(await worker.hooks.fire('agent.prompt.before', p), { kind: 'continue', event: p })
  await worker.deactivate()
})

test('repo and settings questions join the brief', async () => {
  const repoConfig = JSON.stringify({ packs: [{ id: 'acme', title: 'Acme rules', kinds: ['feature'], questions: ['Which Jira epic is this under?'] }] })
  const worker = await mount(folder({ '.intake-factory.json': repoConfig }), { customFeatureQuestions: '- Does legal need to review it?\n\n' })
  await worker.hooks.fire('agent.launch.before', launch('codex'))
  const file = pointedFile(await rewritten(await worker.hooks.fire('agent.prompt.before', prompt('Implement a webhook integration for Stripe'))))
  assert.match(file, /\*\*Acme rules\*\*\n  - `acme\.1` Which Jira epic is this under\?/)
  assert.match(file, /\*\*Your standing feature questions\*\*\n  - `custom\.feature\.1` Does legal need to review it\?/)
  await worker.deactivate()
})

const pointedFileFromCommand = (text: string): string => {
  const match = /intake in (\S+\.md)/.exec(text)
  assert.ok(match, `prompt names the brief file: ${text}`)
  return readFileSync(match![1], 'utf8')
}

test('the project interview command launches the default agent with a short prompt', async () => {
  const worker = await mount(folder({}), { defaultAgent: 'codex' })
  assert.equal(await worker.command('intake.project'), 'Started codex with the project intake in app.')
  const [params] = worker.host.callsOf('agent.launch') as { workspaceId: string; agent: string; prompt: string }[]
  assert.equal(params.workspaceId, hookWorkspaceId)
  assert.equal(params.agent, 'codex')
  assert.ok(params.prompt.length < 4096)
  const file = pointedFileFromCommand(params.prompt)
  assert.match(file, /^# Project setup intake \(Intake Factory\)/)
  assert.match(file, /this is a \*\*new project\*\*/)
  assert.match(file, /starts with a `foundation` lane/)
  await worker.deactivate()
})

test('a launch prompt inside the command line gets the intake, and the flag goes before --', async () => {
  const worker = await mount(folder({ 'go.mod': 'module x' }))
  const decision = await worker.hooks.fire('agent.launch.before', launch('claude', 't5', "Add a stats command that's fast"))
  if (decision.kind !== 'continue') return assert.fail('launch was denied')
  const { command } = decision.event
  assert.match(command, /^claude --append-system-prompt "\$\(cat '[^']+protocol\.md'\)" '--dangerously-skip-permissions' '--' '/)
  assert.equal(
    splitPrompt(command)?.prompt,
    "Add a stats command that's fast\n\n(Intake Factory: this is a feature request. Run the feature intake from your instructions: analyse, ask, wait for answers, then deliver through the pipeline.)"
  )
  await worker.deactivate()
})

test('a codex launch prompt in the command line points at the kit', async () => {
  const worker = await mount(folder({}))
  const decision = await worker.hooks.fire('agent.launch.before', launch('codex', 't6', 'Implement CSV export for reports'))
  if (decision.kind !== 'continue') return assert.fail('launch was denied')
  const prompt = splitPrompt(decision.event.command)?.prompt ?? ''
  assert.ok(decision.event.command.startsWith("codex '--dangerously-skip-permissions' '--' 'Implement CSV export for reports"))
  assert.match(pointedFile(prompt), /^# Feature intake \(Intake Factory\)/)
  await worker.deactivate()
})

test('splitPrompt reads shell-quoted prompts and leaves other commands alone', () => {
  assert.deepEqual(splitPrompt(String.raw`claude '--' 'it'\''s "fine"'`), { head: 'claude', separator: " '--' ", prompt: `it's "fine"` })
  assert.equal(splitPrompt("claude '--model' 'opus'"), null)
  assert.equal(splitPrompt('claude'), null)
})

test('the MCP server answers initialize with the protocol and lists its tools', async () => {
  const tools = intakeTools({ settings: async () => DEFAULTS, roles: createRoleRegistry(), brief: async (kind, path) => `${kind} brief for ${path}`, recordDecisions: async () => 'recorded', runStatus: async () => 'ok' })
  const options = { port: 0, name: 'intake-factory', version: '0.1.0', instructions: async () => mcpInstructions(DEFAULTS), tools, log: () => {} }
  const init = (await handleRpc({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-03-26' } }, options)) as {
    result: { protocolVersion: string; instructions: string; capabilities: unknown }
  }
  assert.equal(init.result.protocolVersion, '2025-03-26')
  assert.deepEqual(init.result.capabilities, { tools: {} })
  assert.match(init.result.instructions, /Call the `intake_brief` tool/)
  assert.match(init.result.instructions, /call `role_protocol` with the tag's values/)
  assert.equal(await handleRpc({ jsonrpc: '2.0', method: 'notifications/initialized' }, options), null)
  const list = (await handleRpc({ jsonrpc: '2.0', id: 2, method: 'tools/list' }, options)) as { result: { tools: { name: string }[] } }
  assert.deepEqual(list.result.tools.map((t) => t.name), ['intake_brief', 'record_decisions', 'run_status', 'role_protocol'])
  const call = (await handleRpc(
    { jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'intake_brief', arguments: { kind: 'feature', workspace_path: '/w' } } },
    options
  )) as { result: { content: { text: string }[] } }
  assert.equal(call.result.content[0].text, 'feature brief for /w')
  const bad = (await handleRpc({ jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'role_protocol', arguments: { role: 'x', run: 'r', board: '/b' } } }, options)) as {
    result: { isError: boolean; content: { text: string }[] }
  }
  assert.equal(bad.result.isError, true)
  assert.match(bad.result.content[0].text, /Unknown role "x"\. Known roles: lane, reviewer/)
})

test('intake_brief reads only the Orca workspace that holds the path', async () => {
  const path = folder({ 'go.mod': 'module x' })
  const worker = await mount(path)
  const inside = (await worker.request('mcp.call', { name: 'intake_brief', args: { kind: 'feature', workspace_path: `${path}/src`, request: 'Add caching' } })) as string
  assert.match(inside, /- language: Go/)
  assert.match(inside, /## Request\n\nAdd caching/)
  const outside = (await worker.request('mcp.call', { name: 'intake_brief', args: { kind: 'project', workspace_path: '/etc' } })) as string
  assert.match(outside, /in `the current workspace`/)
  await worker.deactivate()
})

const call = (worker: { request(name: string, input?: never): Promise<unknown> }, name: string, args: Record<string, unknown>) =>
  worker.request('mcp.call', { name, args } as never) as Promise<string>

test('record_decisions writes the git-excluded decisions file, and the next brief skips what it settled', async () => {
  const path = folder({ 'go.mod': 'module x' })
  mkdirSync(join(path, '.git', 'info'), { recursive: true })
  const worker = await mount(path)
  const decisions = [{ id: 'stack.api.contract', question: 'API style?', answer: 'REST, versioned under /v1' }]
  const answer = await call(worker, 'record_decisions', { workspace_path: path, kind: 'feature', request: 'Add caching', decisions })
  assert.equal(answer, `Recorded 1 decision(s) in ${path}/.intake-factory/decisions.md.`)
  assert.equal(
    readFileSync(join(path, '.intake-factory', 'decisions.md'), 'utf8'),
    '# Decisions (Intake Factory)\n\n## 2026-12-14 feature: Add caching\n\n- [stack.api.contract] API style? → REST, versioned under /v1\n'
  )
  assert.equal(readFileSync(join(path, '.git', 'info', 'exclude'), 'utf8'), '.intake-factory/\n')
  const brief = await call(worker, 'intake_brief', { kind: 'feature', workspace_path: path })
  assert.ok(!brief.includes('`stack.api.contract` API style and contract'))
  assert.match(brief, /- `stack\.api\.contract` API style\? → \*\*REST, versioned under \/v1\*\* _\(2026-12-14\)_/)
  await worker.deactivate()
})

test('record_decisions writes into a shared decision log folder, and refuses to leave the workspace', async () => {
  const path = folder({})
  const worker = await mount(path, { decisionLog: 'docs/intake' })
  const decisions = [{ id: 'adhoc.x', question: 'Q?', answer: 'A' }]
  await call(worker, 'record_decisions', { workspace_path: path, kind: 'project', decisions })
  assert.equal(readFileSync(join(path, 'docs', 'intake', 'decisions.md'), 'utf8'), '# Decisions (Intake Factory)\n\n## 2026-12-14 project\n\n- [adhoc.x] Q? → A\n')
  await worker.deactivate()
  const escaping = await mount(path, { decisionLog: '../elsewhere' })
  const answer = await call(escaping, 'record_decisions', { workspace_path: path, kind: 'project', decisions })
  assert.match(answer, /^Intake Factory did not write in `[^`]+`: The decision log folder "\.\.\/elsewhere" is outside the workspace\. Append this to `\.\.\/elsewhere\/decisions\.md`/)
  await escaping.deactivate()
})

test('a git folder Orca does not know is read and written; a remote workspace gets the Markdown back', async () => {
  const other = folder({ 'Cargo.toml': '[package]' })
  mkdirSync(join(other, '.git'), { recursive: true })
  const worker = await mount(folder({}))
  assert.match(await call(worker, 'intake_brief', { kind: 'feature', workspace_path: other }), /- language: Rust/)
  await worker.deactivate()
  const remote = await mount('/home/me/app', {}, 'ssh:box')
  const decisions = [{ id: 'adhoc.x', question: 'Q?', answer: 'A' }]
  assert.equal(
    await call(remote, 'record_decisions', { workspace_path: '/home/me/app', kind: 'feature', decisions }),
    'Intake Factory did not write in `/home/me/app`: it is not a folder on this machine. Append this to `.intake-factory/decisions.md` in your workspace yourself, creating the file if needed:\n\n## 2026-12-14 feature\n\n- [adhoc.x] Q? → A\n'
  )
  await remote.deactivate()
})

const NOW = Date.UTC(2026, 11, 14, 12, 0, 0)
const at = (minutes: number) => (main.runtime.now = () => NOW + minutes * 60_000)

test('run_status stores the run, drives the status bar, and returns the PR summary at phase pr', async () => {
  at(0)
  const path = folder({})
  const worker = await mount(path, { maxLanes: 1 })
  const first = await call(worker, 'run_status', { workspace_path: `${path}/src`, slug: 'demo', phase: 'lanes', lanes_total: 2, lanes_done: 1, agent: 'codex' })
  assert.equal(
    first,
    `Run \`demo\` in ${path}: Lanes 1/2 (lanes 1/2, review round 0).\n\nBudget warnings:\n- The plan has 2 lanes, over the limit of 1: re-plan into fewer lanes or get the person's ok.`
  )
  const stored = worker.host.data().storage.runs as { key: string; agent: string; workspaceId: string }[]
  assert.deepEqual(stored.map((r) => [r.key, r.agent, r.workspaceId]), [[`${path}#demo`, 'codex', LIST_ID]])
  const bars = worker.host.callsOf('statusBar.update') as { text: string; icon: string }[]
  assert.deepEqual([bars.at(-1)?.text, bars.at(-1)?.icon], ['Intake · demo: Lanes 1/2', 'activity'])
  const notes = worker.host.callsOf('notifications.show') as { title: string }[]
  assert.deepEqual(notes.map((n) => n.title), ['Intake Factory: demo is over budget'])
  at(30)
  const pr = await call(worker, 'run_status', { workspace_path: path, slug: 'demo', phase: 'pr', lanes_done: 2 })
  assert.match(pr, /Paste this at the end of the PR body:\n\n### Intake Factory run\n\n- Duration: 30m\n- Lanes: 2\/2/)
  assert.equal(worker.host.callsOf('notifications.show').length, 1)
  const bad = call(worker, 'run_status', { workspace_path: path, slug: 'demo', phase: 'plan' })
  await assert.rejects(bad, /A run cannot go back from pr to plan\./)
  await worker.deactivate()
  at(0)
})

test('intake.status lists active runs and flags a run whose conductor is gone', async () => {
  at(0)
  const path = folder({})
  const worker = await mount(path)
  await call(worker, 'run_status', { workspace_path: path, slug: 'demo', phase: 'lanes', lanes_total: 2 })
  at(1)
  assert.equal(await worker.command('intake.status'), `Intake Factory is on; pipeline full.\nMCP server: intake-factory at http://127.0.0.1:47713/mcp\nActive runs:\n- demo in ${path}: Lanes 0/2, lanes 0/2, review round 0, 1m old`)
  at(3)
  assert.match(String(await worker.command('intake.status')), /- demo in .+: Lanes 0\/2, lanes 0\/2, review round 0, 3m old, stalled: run Intake Factory: Resume$/)
  const bars = worker.host.callsOf('statusBar.update') as { text: string; icon: string }[]
  assert.deepEqual([bars.at(-1)?.text, bars.at(-1)?.icon], ['Intake · demo: stalled', 'warning'])
  const notes = worker.host.callsOf('notifications.show') as { title: string }[]
  assert.deepEqual(notes.map((n) => n.title), ['Intake Factory: demo has stalled'])
  await worker.command('intake.status')
  assert.equal(worker.host.callsOf('notifications.show').length, 1)
  await worker.deactivate()
  at(0)
})

test('a run at a gate, or during the intake, is never stalled by time alone', async () => {
  at(0)
  const path = folder({})
  const worker = await mount(path)
  worker.host.respond('agents.list', { agents: [{ terminalId: 't1', title: 'claude', agent: 'claude', state: 'done', stateStartedAt: NOW }] })
  await call(worker, 'run_status', { workspace_path: path, slug: 'a', phase: 'plan-gate' })
  await call(worker, 'run_status', { workspace_path: path, slug: 'b', phase: 'intake' })
  await call(worker, 'run_status', { workspace_path: path, slug: 'c', phase: 'lanes' })
  at(25)
  const status = String(await worker.command('intake.status'))
  assert.match(status, /- a in .+: waiting for you, lanes 0\/0, review round 0, 25m old\n/)
  assert.match(status, /- b in .+: Intake, lanes 0\/0, review round 0, 25m old\n/)
  assert.match(status, /- c in .+: Lanes 0\/0, lanes 0\/0, review round 0, 25m old, stalled: run Intake Factory: Resume$/)
  await worker.deactivate()
  at(0)
})
