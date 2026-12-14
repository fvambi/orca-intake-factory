// Run state: where each conductor is in the pipeline, as it reports with `run_status`. Pure, so the
// worker, the status bar and the tests share one model.
import type { IntakeKind } from './factory/types.ts'
import type { Settings } from './settings.ts'

export const PHASES = ['intake', 'plan', 'plan-gate', 'lanes', 'review', 'feedback', 'pr-gate', 'pr', 'done', 'stopped'] as const
export type RunPhase = (typeof PHASES)[number]

export type RunState = {
  /** `${workspacePath}#${slug}` */
  key: string
  workspacePath: string
  workspaceId: string | null
  slug: string
  runId: string | null
  kind: IntakeKind
  request: string
  issue: string | null
  /** The conductor's agent, such as `claude`, so a resume starts the same one. */
  agent: string | null
  phase: RunPhase
  lanes: { total: number; done: number }
  reviewRound: number
  note: string
  startedAt: number
  updatedAt: number
  history: { phase: RunPhase; at: number }[]
}

export type RunUpdate = Partial<Pick<RunState, 'runId' | 'kind' | 'request' | 'issue' | 'agent' | 'phase' | 'note' | 'reviewRound'>> & {
  lanesTotal?: number
  lanesDone?: number
}

export type RunBase = { workspacePath: string; workspaceId: string | null; slug: string }

const TERMINAL: ReadonlySet<RunPhase> = new Set(['done', 'stopped'])
/** Phases where the person, not an agent, has to act. */
export const GATES: ReadonlySet<RunPhase> = new Set(['plan-gate', 'pr-gate'])
/** Backward moves the pipeline makes: re-planning at the plan gate, and feedback rounds. */
const BACK: Partial<Record<RunPhase, readonly RunPhase[]>> = {
  'plan-gate': ['plan'],
  feedback: ['lanes', 'review'],
  'pr-gate': ['lanes', 'review', 'feedback']
}

export const isActive = (s: RunState) => !TERMINAL.has(s.phase)

export function parsePhase(value: unknown): RunPhase {
  const phase = PHASES.find((p) => p === value)
  if (!phase) throw new Error(`Unknown phase "${String(value)}". Phases: ${PHASES.join(', ')}`)
  return phase
}

export const runKey = (workspacePath: string, slug: string) => `${workspacePath}#${slug}`

function checkTransition(from: RunPhase, to: RunPhase): void {
  if (from === to) return
  if (TERMINAL.has(from)) throw new Error(`The run is ${from}; start a new run with a new slug.`)
  if (to === 'stopped' || PHASES.indexOf(to) > PHASES.indexOf(from) || BACK[from]?.includes(to)) return
  throw new Error(`A run cannot go back from ${from} to ${to}.`)
}

export function applyUpdate(prev: RunState | null, base: RunBase, update: RunUpdate, now: number): RunState {
  const phase = update.phase ?? prev?.phase ?? 'intake'
  if (prev) checkTransition(prev.phase, phase)
  const start: RunState = prev ?? {
    key: runKey(base.workspacePath, base.slug),
    workspacePath: base.workspacePath,
    workspaceId: base.workspaceId,
    slug: base.slug,
    runId: null,
    kind: 'feature',
    request: '',
    issue: null,
    agent: null,
    phase,
    lanes: { total: 0, done: 0 },
    reviewRound: 0,
    note: '',
    startedAt: now,
    updatedAt: now,
    history: [{ phase, at: now }]
  }
  const entered = prev !== null && phase !== prev.phase
  const total = update.lanesTotal ?? start.lanes.total
  return {
    ...start,
    workspaceId: base.workspaceId ?? start.workspaceId,
    runId: update.runId ?? start.runId,
    kind: update.kind ?? start.kind,
    request: update.request ?? start.request,
    issue: update.issue ?? start.issue,
    agent: update.agent ?? start.agent,
    note: update.note ?? start.note,
    phase,
    lanes: { total, done: Math.min(update.lanesDone ?? start.lanes.done, total || Infinity) },
    // Entering review starts the next round, unless the conductor names it.
    reviewRound: update.reviewRound ?? (entered && phase === 'review' ? start.reviewRound + 1 : start.reviewRound),
    updatedAt: now,
    history: entered ? [...start.history, { phase, at: now }] : start.history
  }
}

export function budgetWarnings(
  state: RunState,
  s: Pick<Settings, 'maxLanes' | 'maxRunMinutes' | 'maxReviewRounds'>,
  now: number
): string[] {
  const out: string[] = []
  if (state.lanes.total > s.maxLanes)
    out.push(`The plan has ${state.lanes.total} lanes, over the limit of ${s.maxLanes}: re-plan into fewer lanes or get the person's ok.`)
  if (s.maxRunMinutes > 0 && now - state.startedAt > s.maxRunMinutes * 60_000)
    out.push(`The run is over its ${s.maxRunMinutes} minute budget: start no new lanes; finish what runs and go to the PR gate.`)
  if (state.reviewRound > s.maxReviewRounds)
    out.push(
      `Review round ${state.reviewRound} is over the limit of ${s.maxReviewRounds}: put the remaining findings in the PR as known issues.`
    )
  return out
}

export function duration(ms: number): string {
  const minutes = Math.max(0, Math.round(ms / 60_000))
  if (minutes < 60) return `${minutes}m`
  return `${Math.floor(minutes / 60)}h ${minutes % 60}m`
}

const LABELS: Record<RunPhase, string> = {
  intake: 'Intake',
  plan: 'Plan',
  'plan-gate': 'Plan gate',
  lanes: 'Lanes',
  review: 'Review',
  feedback: 'Feedback',
  'pr-gate': 'PR gate',
  pr: 'PR',
  done: 'done',
  stopped: 'stopped'
}

/** A run's phase in a few words: `Lanes 1/2`, `Review 2`, `waiting for you`. */
export function phaseText(state: RunState): string {
  if (GATES.has(state.phase)) return 'waiting for you'
  if (state.phase === 'lanes') return `Lanes ${state.lanes.done}/${state.lanes.total}`
  if (state.phase === 'review') return `Review ${state.reviewRound}`
  return LABELS[state.phase]
}

const RECENT_MS = 10 * 60_000

export type StatusBar = { text: string; tooltip: string; icon: 'bot' | 'activity' | 'warning' | 'check' }
/** What the status bar shows beyond the runs: stalled run keys and an MCP server problem. */
export type StatusExtras = { stalled?: ReadonlySet<string>; server?: string | null; serverBlocked?: boolean }

/** Orca's limits for a status bar item; it turns line breaks into spaces. */
const TEXT_MAX = 64
const TOOLTIP_MAX = 256

const clip = (text: string, max: number) => (text.length <= max ? text : `${text.slice(0, max - 1)}…`)
const folderName = (path: string) => path.replace(/\/+$/, '').split('/').pop() || path

export function statusBarText(runs: RunState[], now: number, extras: StatusExtras = {}): StatusBar {
  const stalled = (r: RunState) => extras.stalled?.has(r.key) ?? false
  // What needs the person comes first: a stalled run, then one waiting at a gate, then the newest.
  const rank = (r: RunState) => (stalled(r) ? 0 : GATES.has(r.phase) ? 1 : 2)
  const active = runs.filter(isActive).sort((a, b) => rank(a) - rank(b) || b.updatedAt - a.updatedAt)
  const footer = extras.server ? ` · ${extras.server}` : ''
  const warn = extras.serverBlocked || active.some((r) => GATES.has(r.phase) || stalled(r))
  if (!active.length) {
    const last = runs.filter((r) => r.phase === 'done' && now - r.updatedAt < RECENT_MS).sort((a, b) => b.updatedAt - a.updatedAt)[0]
    const tooltip = clip(`Intake Factory: no active run${footer}`, TOOLTIP_MAX)
    if (last && !extras.serverBlocked) return { text: clip(`Intake · ${last.slug}: done`, TEXT_MAX), tooltip, icon: 'check' }
    return { text: 'Intake', tooltip, icon: extras.serverBlocked ? 'warning' : 'bot' }
  }
  const entries = active.map(
    (r) =>
      `${r.slug} in ${folderName(r.workspacePath)}: ${phaseText(r)}, ${duration(now - r.startedAt)} old${stalled(r) ? ', stalled: run Intake Factory: Resume the last run here' : ''}`
  )
  let shown = entries.length
  const tooltipOf = (n: number) =>
    `Intake Factory: ${entries.slice(0, n).join('; ')}${n < entries.length ? `; +${entries.length - n} more` : ''}${footer}`
  while (shown > 1 && tooltipOf(shown).length > TOOLTIP_MAX) shown--
  const [lead] = active
  const more = active.length > 1 ? ` (+${active.length - 1})` : ''
  return {
    text: clip(`Intake · ${lead.slug}: ${stalled(lead) ? 'stalled' : phaseText(lead)}`, TEXT_MAX - more.length) + more,
    tooltip: clip(tooltipOf(shown), TOOLTIP_MAX),
    icon: warn ? 'warning' : 'activity'
  }
}

export function runSummary(state: RunState, now: number): string {
  const rows = state.history.map((h, i) => {
    const end = state.history[i + 1]?.at ?? (isActive(state) ? now : state.updatedAt)
    return `| ${LABELS[h.phase]} | ${duration(end - h.at)} |`
  })
  const end = isActive(state) ? now : state.updatedAt
  return [
    '### Intake Factory run',
    '',
    `- Duration: ${duration(end - state.startedAt)}`,
    `- Lanes: ${state.lanes.done}/${state.lanes.total}`,
    `- Review rounds: ${state.reviewRound}`,
    '',
    '| Phase | Time |',
    '| --- | --- |',
    ...rows
  ].join('\n')
}

/** Keeps at most `cap` runs: the oldest finished go first, then the oldest active. */
export function capRuns(runs: RunState[], cap = 50): RunState[] {
  if (runs.length <= cap) return runs
  const byAge = [...runs].sort((a, b) => a.updatedAt - b.updatedAt)
  const drop = new Set([...byAge.filter((r) => !isActive(r)), ...byAge.filter(isActive)].slice(0, runs.length - cap).map((r) => r.key))
  return runs.filter((r) => !drop.has(r.key))
}
