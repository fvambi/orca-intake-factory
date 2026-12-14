// Worker roles. The conductor tags each task spec with a role; the prompt hook appends that
// role's protocol, so every worker follows the same rules for scope, messages and hand-in.
import type { PipelineOptions, Role, RoleTag } from './types.ts'

export const ROLE_HEADING = 'Intake Factory role protocol'

const comms = (tag: RoleTag) => `## Talking to the other agents

You are one of several agents in Orca run \`${tag.run}\`. The conductor coordinates; the others work in their own worktrees at the same time.

- **Read the board first and on every wake:** \`${tag.board}\`. It lists every lane, its owner (dispatch id), branch, owned paths and status, plus the contracts and decisions so far. \`plan.md\` sits beside it.
- **Progress, so others can see where you are:** after each milestone run \`orca orchestration task-update --note "<state, files touched, next step>"\` (500 characters at most). Notes never wake anyone.
- **Contracts:** before you create or change anything another lane uses (an interface, type, schema, route, event, config key or file the plan lists under Contracts), tell the conductor: \`orca orchestration send --type handoff --subject "contract: <name>" --body-file <file>\` with what changed and where. The conductor records it on the board and forwards it to the lanes it affects.
- **Need something from another lane:** look up its dispatch id on the board and send \`orca orchestration send --to dispatch:<id> --type question --subject "<topic>" --body-file <file>\`, then end your turn; Orca wakes you with the answer. If that send is refused, ask the conductor instead.
- **Blocked or unsure about scope:** \`orca orchestration ask --question "<question>"\`, then end your turn.
- **Mail from another agent:** answer only what it asks with \`orca orchestration reply --id <message_id> --body-file <file>\`. No acknowledgements.
- Write message bodies to a file and pass \`--body-file\`. Never use heredocs. Never poll: Orca wakes you.
- Never run an intake and never ask the person directly: the conductor owns the conversation with them.`

const lane: Role = {
  id: 'lane',
  title: 'Lane worker',
  render: (tag) => `# ${ROLE_HEADING}: lane \`${tag.lane ?? '?'}\`

You implement one lane of a planned change. Your spec above names its goal, owned paths, contracts and acceptance criteria.

## Rules

1. Read \`plan.md\` and the board before you write code. Follow the decisions recorded there.
2. Edit only the paths your lane owns. If you must change anything else, ask the conductor first.
3. Follow the project's conventions; add or update the tests your acceptance criteria name.
4. Commit on your branch in small, clear commits. Never push, never open a PR, never merge other branches: the conductor integrates.
5. Run the checks for your scope (tests, lint, types) before you finish.
6. Finish as your dispatch preamble says (\`worker_done\`, outcome \`succeeded\` or \`failed\`). Your report lists what changed, files, contracts you published, commands you ran with their results, and anything left open.
7. When the conductor sends you review feedback later, it arrives as a follow-up task: fix it on the same branch, rerun your checks, and finish with \`worker_done\` again.

${comms(tag)}
`
}

const reviewer: Role = {
  id: 'reviewer',
  title: 'Reviewer',
  render: (tag) => `# ${ROLE_HEADING}: reviewer${tag.focus ? ` (${tag.focus})` : ''}

You review the integrated change. You do not edit files.${
    tag.focus
      ? `\n\n**Your focus: ${tag.focus}.** Other reviewers cover the rest at the same time, so stay in your focus. Name a serious problem outside it in one line at the end, without investigating it.`
      : ''
  }

## Rules

1. Read \`plan.md\`, the board and the diff your spec names.
2. Check, in order: acceptance criteria met; contracts consistent across lanes (names, types, payloads); correctness and edge cases; tests that prove the behaviour; security; project conventions.
3. Run the project's tests and checks when you can; report their results.
4. For each finding give: severity (blocker, major, minor), \`file:line\`, what is wrong, the owning lane (from the board's owned paths), and a suggested fix. Verify each one against the code: report nothing you have not confirmed.
5. Finish with \`worker_done\` (outcome \`succeeded\` even when you found problems) and the findings as your report, blockers first. Say plainly when there are none.

${comms(tag)}
`
}

export type RoleRegistry = {
  register(role: Role): RoleRegistry
  get(id: string): Role | undefined
  ids(): string[]
  render(tag: RoleTag, options: PipelineOptions): string | null
}

export function createRoleRegistry(seed: Role[] = [lane, reviewer]): RoleRegistry {
  const roles = new Map(seed.map((r) => [r.id, r]))
  const registry: RoleRegistry = {
    register(role) {
      roles.set(role.id, role)
      return registry
    },
    get: (id) => roles.get(id),
    ids: () => [...roles.keys()],
    render(tag, options) {
      const role = roles.get(tag.role)
      return role ? role.render(tag, options) : null
    }
  }
  return registry
}
