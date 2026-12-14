// The factory and classifier on their own, with in-memory snapshots.
import { assert, test } from 'orca/testing'
import { createIntakeFactory } from './factory'
import { classifyPrompt } from '../classify'
import { DEFAULT_PIPELINE, renderPipeline } from './pipeline'
import { createRoleRegistry } from './roles'
import { formatTag, parseTag } from './tags'
import type { Snapshot } from './types'

const snap = (files: Record<string, string>, dirs: string[] = []): Snapshot => ({
  root: '/repo',
  entries: new Set([...Object.keys(files), ...dirs]),
  read: (p) => files[p] ?? null
})

test('an empty repo is a new project and gets only the base project pack', () => {
  const factory = createIntakeFactory()
  const profile = factory.profile(snap({ 'README.md': '', LICENSE: '' }, ['.git/']))
  assert.equal(profile.isEmpty, true)
  assert.deepEqual(
    factory.packsFor('project', profile).map((p) => p.id),
    ['project.base']
  )
})

test('detectors turn manifests into signals that pick stack packs', () => {
  const factory = createIntakeFactory()
  const pkg = JSON.stringify({ dependencies: { next: '15', react: '19' }, devDependencies: { typescript: '5', vitest: '3' } })
  const profile = factory.profile(snap({ 'package.json': pkg, Dockerfile: '' }, ['.github/']))
  assert.deepEqual(profile.signals.map((s) => s.id).sort(), ['docker', 'github', 'nextjs', 'node', 'react', 'typescript', 'vitest'])
  assert.deepEqual(
    factory.packsFor('feature', profile).map((p) => p.id),
    ['feature.base', 'stack.js-frontend']
  )
  assert.deepEqual(
    factory.packsFor('project', profile).map((p) => p.id),
    ['project.base', 'project.existing', 'stack.js-frontend', 'stack.node', 'stack.docker']
  )
})

test('an Orca plugin without package.json is an existing TypeScript codebase', () => {
  const factory = createIntakeFactory()
  const files = { 'orca-plugin.json': '{}', 'tsconfig.json': '{}', 'src/index.ts': '' }
  const profile = factory.profile(snap(files, ['src/']))
  assert.equal(profile.isEmpty, false)
  assert.deepEqual(profile.signals.map((s) => s.id).sort(), ['orca-plugin', 'typescript'])
  assert.deepEqual(
    factory.packsFor('project', profile).map((p) => p.id),
    ['project.base', 'project.existing']
  )
  const brief = factory.build('project', snap(files, ['src/']), {
    ...DEFAULT_PIPELINE,
    maxQuestions: 5,
    featureMode: 'always',
    decisionLog: ''
  })
  assert.equal(/new, empty project/.test(brief.markdown), false)
  assert.match(brief.markdown, /Taking over an existing codebase/)
  assert.match(brief.markdown, /What state is the code in/)
})

test('tsconfig.json alone yields typescript, and with package.json yields it once', () => {
  const factory = createIntakeFactory()
  const ids = (files: Record<string, string>) => factory.profile(snap(files)).signals.map((s) => s.id)
  assert.deepEqual(ids({ 'tsconfig.json': '{}' }), ['typescript'])
  const pkg = JSON.stringify({ devDependencies: { typescript: '5' } })
  assert.deepEqual(ids({ 'package.json': pkg, 'tsconfig.json': '{}' }), ['node', 'typescript'])
  assert.deepEqual(ids({ 'package.json': '{}', 'tsconfig.json': '{}' }), ['node', 'typescript'])
})

test('registering a pack or detector with a known id replaces it', () => {
  const factory = createIntakeFactory()
    .registerDetector({ id: 'infra', detect: () => [{ id: 'k8s', label: 'Kubernetes', category: 'infra' }] })
    .registerPack({ id: 'feature.base', title: 'Ours', kinds: ['feature'], order: 0, questions: [{ id: 'q', text: 'Only this?' }] })
    .registerPack({ id: 'k8s', title: 'Kubernetes', kinds: ['feature'], when: ['k8s'], questions: [{ id: 'h', text: 'Helm?' }] })
  const brief = factory.build('feature', snap({ 'x.yaml': '' }), {
    ...DEFAULT_PIPELINE,
    maxQuestions: 3,
    featureMode: 'always',
    decisionLog: ''
  })
  assert.deepEqual(
    brief.packs.map((p) => p.title),
    ['Ours', 'Kubernetes']
  )
  assert.match(brief.markdown, /Ask at most 3 questions per round/)
})

test('a detector that throws is skipped', () => {
  const factory = createIntakeFactory().registerDetector({
    id: 'boom',
    detect: () => {
      throw new Error('x')
    }
  })
  assert.deepEqual(
    factory.profile(snap({ 'go.mod': '' })).signals.map((s) => s.id),
    ['go']
  )
})

test('classifyPrompt', () => {
  assert.equal(classifyPrompt('Please set up a new Laravel project for invoices'), 'project')
  assert.equal(classifyPrompt('Bootstrap the repository with a monorepo layout'), 'project')
  assert.equal(classifyPrompt('Implement password reset flow'), 'feature')
  assert.equal(classifyPrompt('We need a new feature: team invites'), 'feature')
  assert.equal(classifyPrompt('Fix the typo in the footer'), null)
  assert.equal(classifyPrompt('Add an export page, skip the questions'), null)
})

test('role tags round-trip, and placeholder examples are not tags', () => {
  const tag = { role: 'lane', run: 'run_42', lane: 'api', board: '/Users/me/my repo/.intake-factory/invites/board.md' }
  const line = formatTag(tag)
  assert.equal(line, '[intake-factory role=lane run=run_42 lane=api board="/Users/me/my repo/.intake-factory/invites/board.md"]')
  assert.deepEqual(parseTag(`Task t1, Dispatch d1\n${line}\nBuild the API`), tag)
  assert.equal(parseTag(formatTag({ role: 'lane', run: '<run_id>', lane: '<lane>', board: '<abs path>/board.md' })), null)
  assert.equal(parseTag('no tag here'), null)
  const review = formatTag({ role: 'reviewer', run: 'run_42', board: '/b/board.md', focus: 'api design' })
  assert.equal(review, '[intake-factory role=reviewer run=run_42 board=/b/board.md focus="api design"]')
  assert.deepEqual(parseTag(review), { role: 'reviewer', run: 'run_42', board: '/b/board.md', lane: undefined, focus: 'api design' })
  assert.equal(parseTag('[intake-factory role=reviewer run=r board=/b focus=<focus>]'), null)
})

test('the plan states the lane cap, and the time budget when there is one', () => {
  const capped = renderPipeline('feature', { ...DEFAULT_PIPELINE, maxLanes: 3 })
  assert.match(capped, /and at most 3 in all; more needs the person's explicit ok\./)
  assert.ok(!capped.includes('budget of'))
  assert.match(
    renderPipeline('feature', { ...DEFAULT_PIPELINE, maxRunMinutes: 90 }),
    /   - The run has a budget of 90 minutes from the start of the intake: plan work that fits\. When `run_status` says it is spent, start no new lanes/
  )
})

test('a review focus per line starts one reviewer each, taking reviewer agents in turn', () => {
  const text = renderPipeline('feature', {
    ...DEFAULT_PIPELINE,
    reviewFocus: 'correctness\n- security\n\ntests',
    reviewerAgent: 'codex, claude'
  })
  assert.match(
    text,
    /   - `\.intake-factory\/<slug>\/review-security\.md` starting with `\[intake-factory role=reviewer run=<run_id> board="<abs path>\/board\.md" focus=security\]`/
  )
  assert.match(text, /Start the 3 reviewers together/)
  assert.match(
    text,
    /   - correctness: `orca orchestration worker-start --environment local --spec-file \.intake-factory\/<slug>\/review-correctness\.md --worktree current --agent codex --json`/
  )
  assert.match(text, /   - security: `[^`]+--agent claude --json`/)
  assert.match(text, /   - tests: `[^`]+--agent codex --json`/)
  assert.match(text, /Wait until every reviewer has reported\. Merge their findings into one list/)
  const single = renderPipeline('feature', DEFAULT_PIPELINE)
  assert.ok(!single.includes('Merge their findings'))
})

test('a reviewer with a focus is told to stay in it', () => {
  const text = createRoleRegistry().render({ role: 'reviewer', run: 'r1', board: '/b/board.md', focus: 'security' }, DEFAULT_PIPELINE) ?? ''
  assert.match(
    text,
    /^# Intake Factory role protocol: reviewer \(security\)\n\nYou review the integrated change\. You do not edit files\.\n\n\*\*Your focus: security\.\*\* Other reviewers cover the rest at the same time, so stay in your focus\./
  )
})

test('the pipeline lists its phases and follows the options', () => {
  const text = renderPipeline('project', {
    ...DEFAULT_PIPELINE,
    maxParallelLanes: 2,
    laneAgent: 'codex',
    planApproval: false,
    prDraft: false
  })
  assert.deepEqual(
    [...text.matchAll(/### Phase \d: (.+)/g)].map((m) => m[1]),
    ['Plan', 'Lanes', 'Review', 'Feedback', 'Pull request']
  )
  assert.match(text, /at most 2 at once/)
  assert.match(text, /--agent codex --json/)
  assert.match(text, /--agent <reviewer agent> --json`, then end your turn\. For `<reviewer agent>` pick a different agent/)
  assert.match(text, /starts with a `foundation` lane/)
  assert.ok(!text.includes('**Gate:** show the person the plan'))
  assert.match(text, /gh pr create --title/)
  assert.match(text, /\*\*End the file with the text the `role_protocol` tool \(Intake Factory MCP server\) returns for that tag:\*\*/)
  assert.match(text, /ending with the text `role_protocol` returns for that tag/)
  assert.match(text, /\*\*Gate:\*\* call `run_status` with `phase: "pr-gate"`/)
  assert.match(text, /update the board, and call `run_status` with the new `lanes_done`/)
  assert.match(text, /call `run_status` with `phase: "done"`/)
})

test('roles render their protocol with the tag, and new roles can be registered', () => {
  const roles = createRoleRegistry().register({ id: 'docs', title: 'Docs', render: (t) => `docs for ${t.run}` })
  const lane = roles.render({ role: 'lane', run: 'r1', lane: 'ui', board: '/b/board.md' }, DEFAULT_PIPELINE) ?? ''
  assert.match(lane, /lane `ui`/)
  assert.match(lane, /\*\*Read the board first and on every wake:\*\* `\/b\/board.md`/)
  assert.match(lane, /orca orchestration send --to dispatch:<id> --type question/)
  assert.equal(roles.render({ role: 'docs', run: 'r1', board: '/b' }, DEFAULT_PIPELINE), 'docs for r1')
  assert.equal(roles.render({ role: 'nope', run: 'r1', board: '/b' }, DEFAULT_PIPELINE), null)
})
