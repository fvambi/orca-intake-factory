// What a conductor started after a crash reads first: where the run stood, how to rebuild the
// picture from the board and Orca, and the pipeline from the current phase on.
import { renderPipeline } from './pipeline.ts'
import { duration, phaseText, type RunPhase, type RunState } from '../runs.ts'
import type { PipelineOptions } from './types.ts'

/** The pipeline phase a run phase continues in; null when there is nothing left to do. */
const CONTINUE_AT: Record<RunPhase, string | null> = {
  intake: 'plan',
  plan: 'plan',
  'plan-gate': 'plan',
  lanes: 'lanes',
  review: 'review',
  feedback: 'feedback',
  'pr-gate': 'feedback',
  pr: 'pr',
  done: null,
  stopped: null
}

export function renderResumeBrief(state: RunState, options: PipelineOptions, now: number): string {
  const dir = `${state.workspacePath}/.intake-factory/${state.slug}`
  const from = CONTINUE_AT[state.phase]
  const facts = [
    `- Workspace: \`${state.workspacePath}\``,
    `- ${state.kind === 'project' ? 'Project setup' : 'Feature'}: ${state.request || '(request not recorded)'}`,
    state.issue ? `- GitHub issue: ${state.issue}` : null,
    state.runId ? `- Orca run: \`${state.runId}\`` : null,
    `- Phase: **${state.phase}** (${phaseText(state)}); lanes ${state.lanes.done}/${state.lanes.total} merged; review round ${state.reviewRound}`,
    state.note ? `- Last note: ${state.note}` : null,
    `- Last report: ${duration(now - state.updatedAt)} ago`
  ].filter((line): line is string => line !== null)
  if (!from)
    return `# Intake Factory run \`${state.slug}\`\n\n${facts.join('\n')}\n\nThis run is ${state.phase}; there is nothing to resume.`
  const intake =
    state.phase === 'intake'
      ? '\n\nThe intake was still under way. Read what is already recorded in the decisions file, ask the person only what is still open, get the go-ahead, then plan.'
      : ''
  return `# Resume Intake Factory run \`${state.slug}\`

The conductor of this run stopped. You take over as its conductor.

${facts.join('\n')}

## First

Call \`run_status\` with \`workspace_path: "${state.workspacePath}"\`, \`slug: "${state.slug}"\`, \`phase: "${state.phase}"\` and \`agent\` (your own agent id), so the run shows as live again.

## Rebuild the picture

1. Read \`${dir}/plan.md\` and \`${dir}/board.md\`: the lanes, their owners (dispatch ids), branches, status, contracts and decisions.
2. See what Orca knows: \`orca orchestration task-list --environment local\` for every task's state, then \`orca orchestration inbox\` and \`orca orchestration check\` for messages that came in while no one was listening (the orchestration skill has the details).
3. See what is merged: \`git log --oneline --merges\` on your branch, and \`git branch --list '${state.slug}-*'\` for the lane branches.
4. Bring the board up to date: lanes whose work is merged are done; a lane whose worker is gone without a \`worker_done\` gets a new worker on its task. Answer pending questions before you start anything new.
5. Tell the person in two lines where the run stands, then go on.${intake}

${renderPipeline(state.kind, options, from)}`
}
