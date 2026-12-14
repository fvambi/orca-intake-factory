// The MCP tools that keep state, called as an agent calls them, against real folders on disk.
import { afterEach, assert, test } from 'orca/testing'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { at, call, cleanup, folder, LIST_ID, mount, NOW } from './test-kit'

afterEach(cleanup)

test('record_decisions writes to the git common dir, and the next brief skips what it settled', async () => {
  const path = folder({ 'go.mod': 'module x' })
  mkdirSync(join(path, '.git'), { recursive: true })
  const worker = await mount(path)
  const decisions = [{ id: 'stack.api.contract', question: 'API style?', answer: 'REST, versioned under /v1' }]
  const answer = await call(worker, 'record_decisions', { workspace_path: path, kind: 'feature', request: 'Add caching', decisions })
  assert.equal(answer, `Recorded 1 decision(s) in ${path}/.git/intake-factory/decisions.md.`)
  assert.equal(
    readFileSync(join(path, '.git', 'intake-factory', 'decisions.md'), 'utf8'),
    '# Decisions (Intake Factory)\n\n## 2026-12-14 feature: Add caching\n\n- [stack.api.contract] API style? → REST, versioned under /v1\n'
  )
  const brief = await call(worker, 'intake_brief', { kind: 'feature', workspace_path: path })
  assert.ok(!brief.includes('`stack.api.contract` API style and contract'))
  assert.match(brief, /- `stack\.api\.contract` API style\? → \*\*REST, versioned under \/v1\*\* _\(2026-12-14\)_/)
  await worker.deactivate()
})

test('decisions recorded in one worktree are settled in every worktree of the repository', async () => {
  const main = folder({ 'go.mod': 'module x' })
  mkdirSync(join(main, '.git', 'worktrees', 'feature'), { recursive: true })
  writeFileSync(join(main, '.git', 'worktrees', 'feature', 'commondir'), '../..\n', 'utf8')
  const linked = folder({ 'go.mod': 'module x' })
  writeFileSync(join(linked, '.git'), `gitdir: ${join(main, '.git', 'worktrees', 'feature')}\n`, 'utf8')
  const worker = await mount(linked)
  const decisions = [{ id: 'stack.api.contract', question: 'API style?', answer: 'GraphQL' }]
  await call(worker, 'record_decisions', { workspace_path: linked, kind: 'feature', decisions })
  await worker.deactivate()
  const other = await mount(main)
  assert.match(
    await call(other, 'intake_brief', { kind: 'feature', workspace_path: main }),
    /- `stack\.api\.contract` API style\? → \*\*GraphQL\*\*/
  )
  await other.deactivate()
})

test('decisions a 0.2 preview wrote into the worktree are still settled', async () => {
  const path = folder({ 'go.mod': 'module x' })
  mkdirSync(join(path, '.git'), { recursive: true })
  mkdirSync(join(path, '.intake-factory'), { recursive: true })
  writeFileSync(
    join(path, '.intake-factory', 'decisions.md'),
    '## 2026-12-01 feature\n\n- [stack.api.contract] API style? → gRPC\n',
    'utf8'
  )
  const worker = await mount(path)
  assert.match(
    await call(worker, 'intake_brief', { kind: 'feature', workspace_path: path }),
    /- `stack\.api\.contract` API style\? → \*\*gRPC\*\*/
  )
  await worker.deactivate()
})

test('record_decisions writes into a shared decision log folder, and refuses to leave the workspace', async () => {
  const path = folder({})
  const worker = await mount(path, { decisionLog: 'docs/intake' })
  const decisions = [{ id: 'adhoc.x', question: 'Q?', answer: 'A' }]
  await call(worker, 'record_decisions', { workspace_path: path, kind: 'project', decisions })
  assert.equal(
    readFileSync(join(path, 'docs', 'intake', 'decisions.md'), 'utf8'),
    '# Decisions (Intake Factory)\n\n## 2026-12-14 project\n\n- [adhoc.x] Q? → A\n'
  )
  await worker.deactivate()
  const escaping = await mount(path, { decisionLog: '../elsewhere' })
  const answer = await call(escaping, 'record_decisions', { workspace_path: path, kind: 'project', decisions })
  assert.match(
    answer,
    /^Intake Factory did not write in `[^`]+`: The decision log folder "\.\.\/elsewhere" is outside the workspace\. Append this to `\.\.\/elsewhere\/decisions\.md`/
  )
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

test('run_status stores the run, drives the status bar, and returns the PR summary at phase pr', async () => {
  const path = folder({})
  const worker = await mount(path, { maxLanes: 1 })
  const first = await call(worker, 'run_status', {
    workspace_path: `${path}/src`,
    slug: 'demo',
    phase: 'lanes',
    lanes_total: 2,
    lanes_done: 1,
    agent: 'codex'
  })
  assert.equal(
    first,
    `Run \`demo\` in ${path}: Lanes 1/2 (lanes 1/2, review round 0).\n\nBudget warnings:\n- The plan has 2 lanes, over the limit of 1: re-plan into fewer lanes or get the person's ok.`
  )
  const stored = worker.host.data().storage.runs as { key: string; agent: string; workspaceId: string }[]
  assert.deepEqual(
    stored.map((r) => [r.key, r.agent, r.workspaceId]),
    [[`${path}#demo`, 'codex', LIST_ID]]
  )
  const bars = worker.host.callsOf('statusBar.update') as { text: string; icon: string }[]
  assert.deepEqual([bars.at(-1)?.text, bars.at(-1)?.icon], ['Intake · demo: Lanes 1/2', 'activity'])
  const notes = worker.host.callsOf('notifications.show') as { title: string }[]
  assert.deepEqual(
    notes.map((n) => n.title),
    ['Intake Factory: demo is over budget']
  )
  at(30)
  const pr = await call(worker, 'run_status', { workspace_path: path, slug: 'demo', phase: 'pr', lanes_done: 2 })
  assert.match(pr, /Paste this at the end of the PR body:\n\n### Intake Factory run\n\n- Duration: 30m\n- Lanes: 2\/2/)
  assert.equal(worker.host.callsOf('notifications.show').length, 1)
  const bad = call(worker, 'run_status', { workspace_path: path, slug: 'demo', phase: 'plan' })
  await assert.rejects(bad, /A run cannot go back from pr to plan\./)
  await worker.deactivate()
})

test('intake.status lists active runs and flags a run whose conductor is gone', async () => {
  const path = folder({})
  const worker = await mount(path)
  await call(worker, 'run_status', { workspace_path: path, slug: 'demo', phase: 'lanes', lanes_total: 2 })
  at(1)
  assert.equal(
    await worker.command('intake.status'),
    `Intake Factory is on; pipeline full.\nMCP server: intake-factory at http://127.0.0.1:47713/mcp\nActive runs:\n- demo in ${path}: Lanes 0/2, lanes 0/2, review round 0, 1m old`
  )
  at(3)
  assert.match(
    String(await worker.command('intake.status')),
    /- demo in .+: Lanes 0\/2, lanes 0\/2, review round 0, 3m old, stalled: run Intake Factory: Resume$/
  )
  const bars = worker.host.callsOf('statusBar.update') as { text: string; icon: string }[]
  assert.deepEqual([bars.at(-1)?.text, bars.at(-1)?.icon], ['Intake · demo: stalled', 'warning'])
  const notes = worker.host.callsOf('notifications.show') as { title: string }[]
  assert.deepEqual(
    notes.map((n) => n.title),
    ['Intake Factory: demo has stalled']
  )
  await worker.command('intake.status')
  assert.equal(worker.host.callsOf('notifications.show').length, 1)
  await worker.deactivate()
})

test('a shell left in the workspace after the conductor exits still counts as gone', async () => {
  const path = folder({})
  const worker = await mount(path)
  worker.host.respond('agents.list', {
    agents: [{ terminalId: 't1', title: 'zsh', agent: null, state: 'done', stateStartedAt: NOW }]
  })
  await call(worker, 'run_status', { workspace_path: path, slug: 'demo', phase: 'lanes', lanes_total: 2 })
  at(3)
  assert.match(String(await worker.command('intake.status')), /stalled: run Intake Factory: Resume$/)
  await worker.deactivate()
})

test('a run at a gate, or during the intake, is never stalled by time alone', async () => {
  const path = folder({})
  const worker = await mount(path)
  worker.host.respond('agents.list', {
    agents: [{ terminalId: 't1', title: 'claude', agent: 'claude', state: 'done', stateStartedAt: NOW }]
  })
  await call(worker, 'run_status', { workspace_path: path, slug: 'a', phase: 'plan-gate' })
  await call(worker, 'run_status', { workspace_path: path, slug: 'b', phase: 'intake' })
  await call(worker, 'run_status', { workspace_path: path, slug: 'c', phase: 'lanes' })
  at(25)
  const status = String(await worker.command('intake.status'))
  assert.match(status, /- a in .+: waiting for you, lanes 0\/0, review round 0, 25m old\n/)
  assert.match(status, /- b in .+: Intake, lanes 0\/0, review round 0, 25m old\n/)
  assert.match(status, /- c in .+: Lanes 0\/0, lanes 0\/0, review round 0, 25m old, stalled: run Intake Factory: Resume$/)
  await worker.deactivate()
})
