// The delivery pipeline the conductor runs once the person approves the intake:
// plan, lanes, integrate, review, feedback, PR. Each phase is data, so it can be replaced.
import { formatTag } from './tags.ts'
import type { IntakeKind, Phase, PipelineOptions } from './types.ts'

export const DEFAULT_PIPELINE: PipelineOptions = {
  pipeline: 'full',
  maxLanes: 6,
  maxParallelLanes: 4,
  laneAgent: '',
  reviewerAgent: '',
  maxReviewRounds: 2,
  reviewFocus: '',
  maxRunMinutes: 0,
  starterKit: true,
  planApproval: true,
  prApproval: true,
  prDraft: true
}

const plan: Phase = {
  id: 'plan',
  title: 'Plan',
  render: (
    kind,
    o
  ) => `1. Create the Run: \`orca orchestration run-create --environment local --objective "<one line>" --json\`. Note its id.
2. Report it: \`run_status\` with \`phase: "plan"\`, \`run_id\`, \`kind\`, \`request\`${o.issue ? ` and \`issue: "${o.issue}"\`` : ' and, when the work comes from a GitHub issue, `issue`'}. Make the board folder \`.intake-factory/<slug>/\` in your workspace, with the slug you reported at the intake. Add \`.intake-factory/\` to \`.git/info/exclude\` so it is never committed.
3. Write \`plan.md\` there: goal, the intake decisions, architecture, **Contracts** (every interface, type, schema, route, event or config key more than one lane touches, with its exact shape), and a **Lanes** table: id, title, scope, owned paths, depends on, acceptance criteria and the evidence that proves them.
   - Split by ownership: no two lanes may edit the same file. Shared code goes to one owner; the others depend on it.
   - ${kind === 'project' ? `A new project starts with a \`foundation\` lane (${o.starterKit ? 'the scaffold, the starter kit items the person chose: CI, lint and format, tests, AGENTS.md, .editorconfig; and the contracts in code' : 'scaffold, tooling, CI, the contracts in code'}); every other lane depends on it.` : 'Put the contracts that must exist in code first into an early lane the others depend on.'}
   - Small work is one lane. Never plan more lanes than the work has independent parts, and at most ${o.maxLanes} in all; more needs the person's explicit ok.${
     o.maxRunMinutes > 0
       ? `\n   - The run has a budget of ${o.maxRunMinutes} minutes from the start of the intake: plan work that fits. When \`run_status\` says it is spent, start no new lanes; finish what runs and go to the PR gate.`
       : ''
   }
4. Write \`board.md\` beside it: a roster table (lane, task id, dispatch id, branch, owned paths, status, last note), a Contracts log and a Decisions log. Keep it current: it is how the agents know what the others are doing.
5. ${o.planApproval ? '**Gate:** call `run_status` with `phase: "plan-gate"` and `lanes_total`, show the person the plan (lanes, contracts, order) and wait for their approval. Apply their changes before you go on.' : 'Call `run_status` with `lanes_total`, show the person the plan in a short summary, then go on.'}`
}

const lanes: Phase = {
  id: 'lanes',
  title: 'Lanes',
  render: (
    _kind,
    o
  ) => `1. For each lane write \`.intake-factory/<slug>/lanes/<lane>.md\`. Its **first line** is the role tag, with the board's absolute path:
   \`${formatTag({ role: 'lane', run: '<run_id>', lane: '<lane>', board: '<abs path>/board.md' })}\`
   Then: goal, owned paths, the contracts it publishes or uses, acceptance criteria, and the deliverable (commits on its branch plus a \`worker_done\` report). **End the file with the text the \`role_protocol\` tool (Intake Factory MCP server) returns for that tag:** the lane's rules for scope, progress notes and talking to the other lanes.
2. Create a task per lane: \`orca orchestration task-create --environment local --spec-file <lane file> --task-title "<lane>" --deps '<json array of task ids>' --json\`.
3. Start the ready tasks, at most ${o.maxParallelLanes} at once, each in its own child worktree, from one shell command (the orchestration skill's parallel-start form):
   \`orca orchestration worker-start --environment local --task <task_id> --worktree new-child --name <slug>-<lane> --agent ${o.laneAgent.trim() || '<your own agent id>'} --json\`
4. Put each dispatch id and branch on the board, call \`run_status\` with \`phase: "lanes"\`, then **end your turn**. Never poll: Orca wakes you.
5. On each wake, handle the whole batch:
   - **question** from a lane: answer it from the plan and intake with \`orca orchestration reply\`; ask the person only when they must decide.
   - **handoff \`contract: …\`**: record it under Contracts on the board, then forward it to every lane that uses it: \`orca orchestration send --to dispatch:<id> --type handoff --subject "contract: …" --body-file <file>\`.
   - **worker_done**: read the report. Merge the lane's branch into yours (\`git merge --no-ff <branch>\`), run the project's checks, update the board, and call \`run_status\` with the new \`lanes_done\`. Send a conflict or a failing check back to the owning lane. Then start the tasks \`orca orchestration task-list --environment local --ready --brief\` shows.
   - **escalation**: follow the orchestration skill.
6. Start a dependent lane only after its dependencies are merged and committed on your branch, so its worktree starts from that code.`
}

/** One reviewer focus per line of the setting, such as `security`. */
export const reviewFoci = (o: PipelineOptions): string[] =>
  o.reviewFocus
    .split('\n')
    .map((line) => line.replace(/^\s*[-*\d.)]+\s*/, '').trim())
    .filter(Boolean)

/** Reviewers take the agents of the `reviewerAgent` list in turn. */
const reviewerAgent = (o: PipelineOptions, i: number): string => {
  const agents = o.reviewerAgent
    .split(',')
    .map((a) => a.trim())
    .filter(Boolean)
  return agents.length ? agents[i % agents.length] : '<reviewer agent>'
}

const fileSlug = (focus: string) =>
  focus
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '') || 'review'

const pickReviewer = (o: PipelineOptions) =>
  o.reviewerAgent.trim()
    ? ''
    : ' For `<reviewer agent>` pick a different agent than the lanes when one is installed (`orca agent installed`), so the review is independent; else use your own.'

const startReviewer = (file: string, agent: string) =>
  `\`orca orchestration worker-start --environment local --spec-file ${file} --worktree current --agent ${agent} --json\``

const review: Phase = {
  id: 'review',
  title: 'Review',
  render: (_kind, o) => {
    const foci = reviewFoci(o)
    const what = 'naming the diff to review (`git diff <base>...<your branch>`), the plan and the acceptance criteria'
    if (!foci.length)
      return `1. When every lane is merged and the checks pass, call \`run_status\` with \`phase: "review"\` and write \`.intake-factory/<slug>/review.md\`, starting with
   \`${formatTag({ role: 'reviewer', run: '<run_id>', board: '<abs path>/board.md' })}\`
   ${what}, and ending with the text \`role_protocol\` returns for that tag.
2. Start the reviewer in your workspace (it reads, it does not edit): ${startReviewer('<review file>', reviewerAgent(o, 0))}, then end your turn.${pickReviewer(o)}`
    const specs = foci.map(
      (focus) =>
        `   - \`.intake-factory/<slug>/review-${fileSlug(focus)}.md\` starting with \`${formatTag({ role: 'reviewer', run: '<run_id>', board: '<abs path>/board.md', focus })}\``
    )
    const starts = foci.map(
      (focus, i) => `   - ${focus}: ${startReviewer(`.intake-factory/<slug>/review-${fileSlug(focus)}.md`, reviewerAgent(o, i))}`
    )
    return `1. When every lane is merged and the checks pass, call \`run_status\` with \`phase: "review"\` and write one review spec per focus, each ${what}, and ending with the text \`role_protocol\` returns for its tag (pass the \`focus\`):
${specs.join('\n')}
2. Start the ${foci.length} reviewers together in your workspace (they read, they do not edit), from one shell command, then end your turn:
${starts.join('\n')}${pickReviewer(o)}`
  }
}

const feedback: Phase = {
  id: 'feedback',
  title: 'Feedback',
  render: (_kind, o) => `1. Call \`run_status\` with \`phase: "feedback"\`. ${
    reviewFoci(o).length
      ? 'Wait until every reviewer has reported. Merge their findings into one list: findings that name the same problem (same `file:line` or the same cause) become one, with the highest severity. Then verify each against the code.'
      : 'Verify each review finding against the code.'
  } Send each confirmed one to its owning lane as a follow-up: \`orca orchestration send --to dispatch:<id> --type handoff --subject "review: <finding>" --body-file <file>\`. A finished worker reopens for it. Record the findings on the board.
2. When the lanes report back, call \`run_status\` with \`phase: "lanes"\` while they work, merge again, rerun the checks, and send the changed parts to review again (\`phase: "review"\`). Stop after ${o.maxReviewRounds} review round(s); remaining findings go into the PR as known issues.
3. Show the person what was built: summary, how to try it, review outcome, open issues. Route their feedback to the owning lanes the same way.
4. ${o.prApproval ? '**Gate:** call `run_status` with `phase: "pr-gate"`, then wait for the person to approve opening the pull request.' : 'Go on to the PR when the person has no further feedback.'}`
}

const pr: Phase = {
  id: 'pr',
  title: 'Pull request',
  render: (
    _kind,
    o
  ) => `1. Make sure the checks pass on your branch and the board is final. Call \`run_status\` with \`phase: "pr"\`: it returns the run summary.
2. Write \`.intake-factory/<slug>/pr.md\`: summary, intake decisions, lanes and what each delivered, review rounds and their results, test evidence, known issues, and the run summary at the end.
   ${o.issue ? `End the body with \`Closes ${o.issue}\`.` : 'When the work comes from a GitHub issue, end the body with `Closes <issue>`.'}
3. Push and open it: \`git push -u origin HEAD\`, then \`gh pr create ${o.prDraft ? '--draft ' : ''}--title "<title>" --body-file .intake-factory/<slug>/pr.md\`. With no remote or no \`gh\`, tell the person and stop here.
4. Report the PR link to the person, mark the Run's work done on the board, and call \`run_status\` with \`phase: "done"\`. If the person stops the work instead, report \`phase: "stopped"\`.`
}

export const builtinPhases: Phase[] = [plan, lanes, review, feedback, pr]

/** `from` names the phase to start at, for a resumed run; earlier phases are left out. */
export function renderPipeline(kind: IntakeKind, options: PipelineOptions, from?: string, phases: Phase[] = builtinPhases): string {
  const start = Math.max(
    0,
    phases.findIndex((p) => p.id === from)
  )
  const body = phases
    .map((p, i) => `### Phase ${i + 1}: ${p.title}\n\n${p.render(kind, options)}`)
    .slice(start)
    .join('\n\n')
  const intro = start
    ? `Continue the delivery from phase ${start + 1}.`
    : 'After the person approves the intake, deliver it through these phases.'
  return `## Delivery pipeline: you are the conductor

${intro} You coordinate and talk to the person; lane workers write the code, each in its own worktree, and a reviewer checks the result. Use the \`orca\` CLI (the orchestration skill has the details); pass \`--environment local\` to \`run-create\`, \`task-create\`, \`task-list\` and \`worker-start\`. Write every spec and message body to a file and pass it with \`--spec-file\` or \`--body-file\`.

Report progress with the \`run_status\` tool (Intake Factory MCP server) at every phase change, after each lane merge and at each gate. Always pass \`workspace_path\`, \`slug\` and \`agent\` (your own agent id, such as \`claude\` or \`codex\`), so the person sees where the run is and can resume it after a crash. Follow any budget warning it returns.

${body}
`
}
