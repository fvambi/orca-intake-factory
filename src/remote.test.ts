// Workspaces the plugin cannot read (SSH, WSL, unknown): compact prompts that fit Orca's 4096 limit.
import { afterEach, assert, test } from 'orca/testing'
import { renderCompactBrief } from './factory/brief'
import { createIntakeFactory } from './factory/factory'
import { DEFAULT_PIPELINE } from './factory/pipeline'
import { cleanup, folder, hookWorkspaceId, mount } from './test-kit'

afterEach(cleanup)

const OPTIONS = { ...DEFAULT_PIPELINE, maxQuestions: 5, featureMode: 'non-trivial' as const, decisionLog: '' }
const prompt = (text: string, terminalId = 't1') => ({ agent: 'codex', terminalId, prompt: text, inputKind: 'launch' as const })
const launch = (terminalId: string) => ({
  agent: 'codex',
  workspaceId: hookWorkspaceId,
  workspaceKind: 'worktree' as const,
  terminalId,
  command: 'codex',
  env: {}
})

const promptOf = (decision: { kind: string; event?: { prompt: string } }) => {
  assert.equal(decision.kind, 'continue')
  return decision.event!.prompt
}

test('the compact brief asks for intake_brief first and fits its budget', () => {
  const factory = createIntakeFactory()
  const profile = factory.profile({ root: '?', entries: new Set(['(not inspected)']), read: () => null })
  const packs = factory.packsFor('feature', profile)
  const full = renderCompactBrief('feature', packs, { ...OPTIONS, path: '/home/me/app' }, 4000)
  assert.ok(
    full.startsWith(
      '(Intake Factory: this is a feature request. Before you act, call the `intake_brief` tool (Intake Factory MCP server) with kind "feature", workspace_path "/home/me/app" and the request, and follow the brief it returns. Without the tool: analyse the folder yourself (manifests, code, tests, conventions, git history), ask me at most 5 questions per round from these topics'
    )
  )
  assert.match(full, /\n- What is explicitly out of scope for this change\?\n/)
  assert.ok(full.endsWith('- Any rollout needs: feature flag, migration plan, docs, changelog?)'))
  const short = renderCompactBrief('feature', packs, { ...OPTIONS, path: '/home/me/app' }, 700)
  assert.ok(short.length <= 700, `${short.length}`)
  assert.ok(short.endsWith('?)'))
  assert.equal(renderCompactBrief('feature', packs, OPTIONS, 40).length, 40)
  assert.equal(renderCompactBrief('feature', packs, OPTIONS, 0), '')
})

test('a prompt in an SSH workspace gets the compact intake naming its path', async () => {
  const worker = await mount('/home/me/app', {}, 'ssh:box')
  await worker.hooks.fire('agent.launch.before', launch('t2'))
  const text = promptOf(await worker.hooks.fire('agent.prompt.before', prompt('Add a health check endpoint', 't2')))
  assert.match(
    text,
    /^Add a health check endpoint\n\n\(Intake Factory: this is a feature request\. Before you act, call the `intake_brief` tool \(Intake Factory MCP server\) with kind "feature", workspace_path "\/home\/me\/app"/
  )
  assert.ok(text.length <= 4096)
  await worker.deactivate()
})

test('a prompt from an unknown workspace names no path, and a long prompt still fits 4096', async () => {
  const worker = await mount(folder({}))
  const text = promptOf(await worker.hooks.fire('agent.prompt.before', prompt('Add a health check endpoint', 't8')))
  assert.match(text, /with kind "feature", workspace_path \(your working directory\) and the request/)
  const long = `Implement the export feature. ${'Details. '.repeat(400)}`
  const rewritten = promptOf(await worker.hooks.fire('agent.prompt.before', prompt(long, 't8')))
  assert.ok(rewritten.startsWith(long))
  assert.ok(rewritten.length <= 4096, `${rewritten.length}`)
  assert.ok(rewritten.endsWith(')'))
  await worker.deactivate()
})

test('the interview commands work in an SSH workspace, with the prompt only', async () => {
  const worker = await mount('/home/me/app', { defaultAgent: 'codex' }, 'ssh:box')
  assert.equal(await worker.command('intake.project'), 'Started codex with the project intake in app.')
  assert.equal(await worker.command('intake.feature'), 'Started codex with the feature intake in app.')
  const [project, feature] = worker.host.callsOf('agent.launch') as { prompt: string }[]
  assert.match(
    project.prompt,
    /^Run the project setup intake for this workspace\.\n\n\(Intake Factory: this is a project setup request\. Before you act, call the `intake_brief` tool/
  )
  assert.match(
    feature.prompt,
    /^Ask me which feature I want to build; I may name a GitHub issue number or URL\.\n\n\(Intake Factory: this is a feature request\./
  )
  assert.ok(project.prompt.length <= 4096 && feature.prompt.length <= 4096)
  await worker.deactivate()
})
