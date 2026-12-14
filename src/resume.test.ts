// Resuming a run whose conductor stopped: the brief, the tool and the command.
import { afterEach, assert, test } from 'orca/testing'
import { readFileSync } from 'node:fs'
import { renderResumeBrief } from './factory/resume'
import { DEFAULT_PIPELINE } from './factory/pipeline'
import { applyUpdate } from './runs'
import { at, call, cleanup, folder, hookWorkspaceId, LIST_ID, mount, NOW } from './test-kit'

afterEach(cleanup)

const BASE = { workspacePath: '/w/app', workspaceId: 'ws1', slug: 'invites' }

test('the resume brief states the run, how to rebuild the picture, and the pipeline from the current phase', () => {
  const run = applyUpdate(
    null,
    BASE,
    { phase: 'lanes', kind: 'feature', request: 'Team invites', runId: 'run_7', lanesTotal: 3, lanesDone: 1, note: 'api merged' },
    NOW
  )
  const text = renderResumeBrief(run, DEFAULT_PIPELINE, NOW + 42 * 60_000)
  assert.match(
    text,
    /^# Resume Intake Factory run `invites`\n\nThe conductor of this run stopped\. You take over as its conductor\.\n\n- Workspace: `\/w\/app`\n- Feature: Team invites\n- Orca run: `run_7`\n- Phase: \*\*lanes\*\* \(Lanes 1\/3\); lanes 1\/3 merged; review round 0\n- Last note: api merged\n- Last report: 42m ago\n/
  )
  assert.match(text, /Call `run_status` with `workspace_path: "\/w\/app"`, `slug: "invites"`, `phase: "lanes"`/)
  assert.match(text, /Read `\/w\/app\/\.intake-factory\/invites\/plan\.md` and `\/w\/app\/\.intake-factory\/invites\/board\.md`/)
  assert.match(text, /`orca orchestration task-list --environment local`/)
  assert.match(text, /Continue the delivery from phase 2\./)
  assert.deepEqual(
    [...text.matchAll(/### Phase (\d): (.+)/g)].map((m) => `${m[1]} ${m[2]}`),
    ['2 Lanes', '3 Review', '4 Feedback', '5 Pull request']
  )
})

test('a finished run has nothing to resume', () => {
  const run = applyUpdate(null, BASE, { phase: 'done' }, NOW)
  assert.match(renderResumeBrief(run, DEFAULT_PIPELINE, NOW), /This run is done; there is nothing to resume\.$/)
})

test('intake.resume relaunches the conductor agent with a short prompt and a fallback file', async () => {
  const path = folder({})
  const worker = await mount(path)
  assert.equal(await worker.command('intake.resume'), 'No active Intake Factory run to resume.')
  await call(worker, 'run_status', {
    workspace_path: path,
    slug: 'invites',
    phase: 'review',
    agent: 'codex',
    kind: 'feature',
    request: 'Team invites'
  })
  at(30)
  assert.equal(await worker.command('intake.resume'), `Started codex to resume invites in ${path}.`)
  const [launched] = worker.host.callsOf('agent.launch') as { workspaceId: string; agent: string; prompt: string }[]
  assert.equal(launched.workspaceId, hookWorkspaceId)
  assert.equal(launched.agent, 'codex')
  const match =
    /^Intake Factory: resume the run `invites` in (.+)\. Call the `resume_brief` tool \(Intake Factory MCP server\) with workspace_path "(.+)" and slug "invites", then follow what it returns\. If that tool is not available, read (\S+resume-invites\.md) and follow it\.$/.exec(
      launched.prompt
    )
  assert.ok(match, launched.prompt)
  assert.equal(match![2], path)
  assert.match(
    readFileSync(match![3], 'utf8'),
    /^# Resume Intake Factory run `invites`[\s\S]+- Last report: 30m ago[\s\S]+### Phase 3: Review/
  )
  assert.equal(await call(worker, 'resume_brief', { workspace_path: path, slug: 'invites' }), readFileSync(match![3], 'utf8'))
  await assert.rejects(
    call(worker, 'resume_brief', { workspace_path: path, slug: 'nope' }),
    new RegExp(`No run "nope" is recorded for ${path}\\. Runs here: invites \\(review\\)\\.`)
  )
  await worker.deactivate()
})

test('a remote run resumes with the prompt only, in the default agent', async () => {
  const worker = await mount('/home/me/app', { defaultAgent: 'claude' }, 'ssh:box')
  await call(worker, 'run_status', { workspace_path: '/home/me/app', slug: 'api', phase: 'lanes' })
  assert.equal(await worker.command('intake.resume'), 'Started claude to resume api in /home/me/app.')
  const [launched] = worker.host.callsOf('agent.launch') as { workspaceId: string; prompt: string }[]
  assert.equal(
    launched.prompt,
    'Intake Factory: resume the run `api` in /home/me/app. Call the `resume_brief` tool (Intake Factory MCP server) with workspace_path "/home/me/app" and slug "api", then follow what it returns.'
  )
  const stored = worker.host.data().storage.runs as { workspaceId: string }[]
  assert.equal(stored[0].workspaceId, LIST_ID)
  await worker.deactivate()
})
