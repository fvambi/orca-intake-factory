// Run state transitions, budgets, the status bar text and the PR summary.
import { assert, test } from 'orca/testing'
import { applyUpdate, budgetWarnings, capRuns, parsePhase, runSummary, statusBarText, type RunState } from './runs'

const BASE = { workspacePath: '/w/app', workspaceId: 'ws1', slug: 'demo' }
const MIN = 60_000
const T0 = Date.UTC(2026, 11, 14, 9, 0, 0)

const walk = (...steps: [Parameters<typeof applyUpdate>[2], number][]): RunState =>
  steps.reduce<RunState | null>((prev, [update, at]) => applyUpdate(prev, BASE, update, T0 + at * MIN), null)!

test('a run starts at intake and moves forward through the phases', () => {
  const run = walk(
    [{ kind: 'feature', request: 'Add export' }, 0],
    [{ phase: 'plan', lanesTotal: 2 }, 10],
    [{ phase: 'lanes' }, 15],
    [{ lanesDone: 1 }, 40]
  )
  assert.equal(run.key, '/w/app#demo')
  assert.equal(run.phase, 'lanes')
  assert.deepEqual(run.lanes, { total: 2, done: 1 })
  assert.deepEqual(
    run.history.map((h) => h.phase),
    ['intake', 'plan', 'lanes']
  )
  assert.equal(run.updatedAt, T0 + 40 * MIN)
})

test('entering review counts the round; feedback may go back to lanes', () => {
  const run = walk(
    [{ phase: 'lanes' }, 0],
    [{ phase: 'review' }, 1],
    [{ phase: 'feedback' }, 2],
    [{ phase: 'lanes' }, 3],
    [{ phase: 'review' }, 4]
  )
  assert.equal(run.reviewRound, 2)
})

test('invalid moves are refused', () => {
  const lanes = walk([{ phase: 'lanes' }, 0])
  assert.throws(() => applyUpdate(lanes, BASE, { phase: 'plan' }, T0), /A run cannot go back from lanes to plan\./)
  const done = applyUpdate(lanes, BASE, { phase: 'done' }, T0)
  assert.throws(() => applyUpdate(done, BASE, { phase: 'lanes' }, T0), /The run is done; start a new run with a new slug\./)
  assert.equal(applyUpdate(done, BASE, { phase: 'done' }, T0).phase, 'done')
  assert.equal(applyUpdate(lanes, BASE, { phase: 'stopped' }, T0).phase, 'stopped')
  assert.throws(() => parsePhase('shipping'), /Unknown phase "shipping"\. Phases: intake, plan, plan-gate/)
})

test('budget warnings name what to do', () => {
  const run = walk([{ phase: 'lanes', lanesTotal: 8, reviewRound: 3 }, 0])
  assert.deepEqual(budgetWarnings(run, { maxLanes: 6, maxRunMinutes: 30, maxReviewRounds: 2 }, T0 + 31 * MIN), [
    "The plan has 8 lanes, over the limit of 6: re-plan into fewer lanes or get the person's ok.",
    'The run is over its 30 minute budget: start no new lanes; finish what runs and go to the PR gate.',
    'Review round 3 is over the limit of 2: put the remaining findings in the PR as known issues.'
  ])
  assert.deepEqual(budgetWarnings(run, { maxLanes: 8, maxRunMinutes: 0, maxReviewRounds: 3 }, T0 + 999 * MIN), [])
})

test('the status bar shows the newest active run, gates and stalls as warnings', () => {
  const lanes = walk([{ phase: 'lanes', lanesTotal: 2, lanesDone: 1 }, 0])
  assert.deepEqual(statusBarText([lanes], T0 + 5 * MIN), {
    text: 'Intake · demo: Lanes 1/2',
    tooltip: 'Intake Factory: demo in app: Lanes 1/2, 5m old',
    icon: 'activity'
  })
  const gate = applyUpdate(lanes, BASE, { phase: 'pr-gate' }, T0 + MIN)
  assert.equal(statusBarText([gate], T0).text, 'Intake · demo: waiting for you')
  assert.equal(statusBarText([gate], T0).icon, 'warning')
  const review = applyUpdate(lanes, BASE, { phase: 'review' }, T0 + MIN)
  assert.equal(statusBarText([review], T0).text, 'Intake · demo: Review 1')
  const stalled = statusBarText([lanes], T0 + 30 * MIN, {
    stalled: new Set([lanes.key]),
    server: 'MCP server: listening on 127.0.0.1:47713'
  })
  assert.deepEqual(stalled, {
    text: 'Intake · demo: stalled',
    tooltip:
      'Intake Factory: demo in app: Lanes 1/2, 30m old, stalled: run Intake Factory: Resume the last run here · MCP server: listening on 127.0.0.1:47713',
    icon: 'warning'
  })
  const other = applyUpdate(null, { ...BASE, slug: 'older' }, { phase: 'plan' }, T0 - MIN)
  assert.equal(statusBarText([other, lanes], T0).text, 'Intake · demo: Lanes 1/2 (+1)')
})

test("the status bar puts stalled and waiting runs first and stays within Orca's length limits", () => {
  const lanes = walk([{ phase: 'lanes', lanesTotal: 2, lanesDone: 1 }, 0])
  const waiting = applyUpdate(null, { ...BASE, slug: 'gate' }, { phase: 'plan-gate' }, T0 - 5 * MIN)
  assert.equal(statusBarText([lanes, waiting], T0).text, 'Intake · gate: waiting for you (+1)')
  const old = applyUpdate(null, { ...BASE, slug: 'old' }, { phase: 'lanes' }, T0 - 50 * MIN)
  assert.equal(statusBarText([lanes, waiting, old], T0, { stalled: new Set([old.key]) }).text, 'Intake · old: stalled (+2)')
  const many = Array.from({ length: 12 }, (_, i) =>
    applyUpdate(
      null,
      {
        ...BASE,
        workspacePath: `/Users/someone/orca/workspaces/a-rather-long-project-name/worktree-${i}`,
        slug: `a-long-feature-slug-${i}`
      },
      { phase: 'plan' },
      T0 - i * MIN
    )
  )
  const bar = statusBarText(many, T0, { server: 'MCP server: listening on 127.0.0.1:47713' })
  assert.ok(bar.tooltip.length <= 256, `${bar.tooltip.length}`)
  assert.ok(bar.text.length <= 64, `${bar.text.length}`)
  assert.match(bar.tooltip, /; \+\d+ more · MCP server: listening on 127\.0\.0\.1:47713$/)
  assert.equal(bar.text, 'Intake · a-long-feature-slug-0: Plan (+11)')
})

test('with no active run the status bar is plain, or shows a run that just finished', () => {
  assert.deepEqual(statusBarText([], T0), { text: 'Intake', tooltip: 'Intake Factory: no active run', icon: 'bot' })
  assert.equal(statusBarText([], T0, { serverBlocked: true }).icon, 'warning')
  const done = walk([{ phase: 'done' }, 0])
  assert.deepEqual(statusBarText([done], T0 + MIN), {
    text: 'Intake · demo: done',
    tooltip: 'Intake Factory: no active run',
    icon: 'check'
  })
  assert.equal(statusBarText([done], T0 + 11 * MIN).text, 'Intake')
})

test('the run summary lists duration, lanes, rounds and time per phase', () => {
  const run = walk(
    [{ phase: 'plan', lanesTotal: 2 }, 0],
    [{ phase: 'lanes' }, 12],
    [{ lanesDone: 2, phase: 'review' }, 80],
    [{ phase: 'pr' }, 95]
  )
  assert.equal(
    runSummary(run, T0 + 100 * MIN),
    [
      '### Intake Factory run',
      '',
      '- Duration: 1h 40m',
      '- Lanes: 2/2',
      '- Review rounds: 1',
      '',
      '| Phase | Time |',
      '| --- | --- |',
      '| Plan | 12m |',
      '| Lanes | 1h 8m |',
      '| Review | 15m |',
      '| PR | 5m |'
    ].join('\n')
  )
})

test('storage keeps 50 runs, dropping the oldest finished first', () => {
  const runs = Array.from({ length: 52 }, (_, i) =>
    applyUpdate(null, { ...BASE, slug: `r${i}` }, { phase: i < 3 ? 'done' : 'lanes' }, T0 + i)
  )
  const kept = capRuns(runs).map((r) => r.slug)
  assert.equal(kept.length, 50)
  assert.deepEqual(kept.slice(0, 2), ['r2', 'r3'])
})
