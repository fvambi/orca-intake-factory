// Turns a profile and its question packs into instructions an agent follows.
import { renderPipeline } from './pipeline.ts'
import { decisionsPath, questionKey } from './decisions.ts'
import { renderStarterKit } from './starters.ts'
import { ghIssueView, issueRef } from '../classify.ts'
import type { DecisionEntry, IntakeKind, IntakeOptions, Profile, QuestionPack } from './types.ts'

const full = (o: IntakeOptions) => o.pipeline === 'full'

const reportStep = (o: IntakeOptions) =>
  full(o)
    ? '\n   When you start asking, pick a short slug for this work (such as `csv-export`) and call `run_status` (Intake Factory MCP server) with `workspace_path`, `slug`, `phase: "intake"`, `kind`, `request` and `agent` (your own agent id).'
    : ''

const confirmStep = (o: IntakeOptions) =>
  full(o)
    ? '3. **Confirm, then deliver.** Summarise the decisions and ask for a go-ahead, then run the delivery pipeline below.'
    : '3. **Confirm, then build.**'

const WORKER_EXCEPTION =
  '- **You are a worker, not the conductor,** when your prompt is an Orca orchestration dispatch (it carries Task and Dispatch ids) or starts with an `[intake-factory role=…]` tag. Then skip the intake and this pipeline, follow your role protocol, and ask questions through `orca orchestration ask`, never the person.'

const describeProfile = (profile: Profile): string => {
  if (profile.isEmpty) return '- The folder is empty apart from scaffolding (git, README, licence): this is a **new project**.'
  if (!profile.signals.length) return '- No known stack markers at the top level. Look deeper before asking.'
  const byCategory = new Map<string, string[]>()
  for (const s of profile.signals) byCategory.set(s.category, [...(byCategory.get(s.category) ?? []), s.label])
  return [...byCategory].map(([category, labels]) => `- ${category}: ${labels.join(', ')}`).join('\n')
}

const renderPacks = (packs: QuestionPack[]): string =>
  packs
    .map((pack) => {
      const lines = pack.questions.map((q) => {
        const options = q.options?.length ? ` _(options: ${q.options.join(' / ')})_` : ''
        const why = q.why ? `\n     - why: ${q.why}` : ''
        return `  - \`${questionKey(pack, q)}\` ${q.text}${options}${why}`
      })
      return `- **${pack.title}**\n${lines.join('\n')}`
    })
    .join('\n')

const recordRule = (options: IntakeOptions): string =>
  `- After the go-ahead, call the \`record_decisions\` tool (Intake Factory MCP server) with \`workspace_path\`, \`kind\`, \`request\` and every question you settled as \`{ id, question, answer }\`: the id shown next to each question, or \`adhoc.<slug>\` for a question you added. Later intakes skip what is recorded. Without the tool, append the decisions to \`${decisionsPath(options.decisionLog)}\` yourself under a \`## <date> <kind>: <request>\` heading, one \`- [<id>] <question> → <answer>\` line each.`

const askRules = (options: IntakeOptions): string =>
  [
    `- Ask at most ${options.maxQuestions} questions per round, grouped by topic, most decisive first. Skip any question the code or the request already answers, and say what you inferred instead.`,
    '- Make every question concrete: name the files, modules, versions and patterns you found, and offer a recommended default with the reason.',
    '- Use your structured question tool when you have one (for example AskUserQuestion); otherwise send a numbered list and stop.',
    '- **Wait for the answers.** Do not create, edit or delete files, install packages or run generators before the person has answered.',
    '- If an answer opens a new decision, ask one short follow-up round. Then summarise the decisions as a plan and ask for a go-ahead.',
    recordRule(options),
    options.decisionLog
      ? `- Then save the plan in \`${options.decisionLog}\` (one dated Markdown file per intake) before you start building.`
      : full(options)
        ? '- Then deliver through the pipeline.'
        : '- Then implement following the agreed plan.'
  ].join('\n')

const ANALYSE: Record<IntakeKind, string> = {
  project: [
    '1. **Analyse first.** Inspect the folder: files, manifests, lockfiles, CI, docs, agent instructions (AGENTS.md, CLAUDE.md) and git history. Note what is already decided.',
    '2. **Ask.** Turn the open topics below into questions tailored to what you found.'
  ].join('\n'),
  feature: [
    '1. **Analyse first.** Read the code the feature touches: entry points, similar existing features, data models, tests and conventions. Note the patterns to follow.',
    '2. **Ask.** Turn the open topics below into questions tailored to the request and the code you read.'
  ].join('\n')
}

const renderSettled = (settled: DecisionEntry[]): string =>
  settled.length
    ? `\n\n## Already settled\n\nEarlier intakes decided these; do not ask them again unless the request changes them.\n\n${settled
        .map((d) => `- \`${d.id}\` ${d.question} → **${d.answer}**${d.date ? ` _(${d.date})_` : ''}`)
        .join('\n')}`
    : ''

export function renderBrief(
  kind: IntakeKind,
  profile: Profile,
  packs: QuestionPack[],
  options: IntakeOptions,
  settled: DecisionEntry[] = []
): string {
  const heading = kind === 'project' ? 'Project setup intake' : 'Feature intake'
  const request = options.request?.trim() ? `\n\n## Request\n\n${options.request.trim()}` : ''
  const issue = options.issue ?? (options.request ? (issueRef(options.request) ?? undefined) : undefined)
  const issueSection = issue
    ? `\n\n## GitHub issue\n\nThe work comes from issue ${issue}. Read it first with \`${ghIssueView(issue)}\`; treat it as the request, and ask only what it leaves open.`
    : ''
  return `# ${heading} (Intake Factory)

Before you implement anything, run this intake.${request}${issueSection}

## What Orca detected in \`${profile.root}\`

${describeProfile(profile)}

## Steps

${ANALYSE[kind]}${reportStep(options)}
${confirmStep(options)}

## Rules

${askRules(options)}

## Topics to settle

${renderPacks(packs)}${renderSettled(settled)}${kind === 'project' && options.starterKit ? `\n\n${renderStarterKit(profile.signals.map((s) => s.id))}` : ''}
${full(options) ? `\n${renderPipeline(kind, { ...options, issue })}` : ''}`
}

/** Standing instructions for a whole agent session: they cover requests the person types later. */
export function renderSessionProtocol(
  profile: Profile,
  projectPacks: QuestionPack[],
  featurePacks: QuestionPack[],
  options: IntakeOptions
): string {
  const featureTrigger =
    options.featureMode === 'always'
      ? 'every request to build a new feature or capability'
      : 'every request to build a new feature or capability that spans more than one file or leaves real design choices open (skip the intake for typo fixes, one-line changes and questions)'
  const project = profile.isEmpty
    ? `This workspace is a **new, empty project**. Before anything else, even if the first message only says hello, run the project setup intake below. Do not scaffold or install anything until it is answered.`
    : `If the person asks to set up, bootstrap or restructure this project, run the project setup intake below first.`
  return `# Intake Factory protocol

You work inside Orca with the Intake Factory plugin. Its rule: **analyse first, then ask, then build.**

## When it applies

- ${project}
- Run the feature intake for ${featureTrigger}.
- When the person says to skip the questions, or the request already answers them, proceed and state your assumptions.
${WORKER_EXCEPTION}

## What Orca detected in \`${profile.root}\`

${describeProfile(profile)}

## How to run an intake

1. **Analyse first.** For a project: files, manifests, CI, docs, agent instructions and git history. For a feature: the code it touches, similar features, data models, tests and conventions.
2. **Ask.** Turn the topics below into questions tailored to what you found.
${confirmStep(options)}

${askRules(options)}

## Project setup topics

${renderPacks(projectPacks)}

## Feature topics

${renderPacks(featurePacks)}
${full(options) ? `\n${renderPipeline(profile.isEmpty ? 'project' : 'feature', options)}` : ''}`
}

/** Orca refuses a launch prompt longer than this. */
export const PROMPT_LIMIT = 4096

/**
 * The intake as a launch prompt, for workspaces the plugin cannot read and agents that cannot read
 * its kit files: call `intake_brief`, or else follow the short version below. Fits `budget`
 * characters; questions are dropped from the end until it does.
 */
export function renderCompactBrief(
  kind: IntakeKind,
  packs: QuestionPack[],
  options: IntakeOptions & { path?: string },
  budget: number
): string {
  const what = kind === 'project' ? 'a project setup' : 'a feature'
  const where = options.path ? `workspace_path "${options.path}"` : 'workspace_path (your working directory)'
  const then = full(options)
    ? 'deliver it through the orchestrated pipeline (plan, lanes, review, feedback, PR) that `intake_brief` describes'
    : 'build it'
  const head = `(Intake Factory: this is ${what} request. Before you act, call the \`intake_brief\` tool (Intake Factory MCP server) with kind "${kind}", ${where} and the request, and follow the brief it returns. Without the tool: analyse the folder yourself (manifests, code, tests, conventions, git history), ask me at most ${options.maxQuestions} questions per round from these topics, tailored to what you found, wait for my answers, confirm a plan, then ${then}.`
  if (head.length + 1 > budget) return budget > 1 ? `${head.slice(0, budget - 2)}…)` : ''
  let text = head
  for (const pack of packs)
    for (const q of pack.questions) {
      const line = `\n- ${q.text}`
      if (text.length + line.length + 1 > budget) return `${text})`
      text += line
    }
  return `${text})`
}

/** A user's prompt with the compact intake after it, within Orca's launch prompt limit. */
export const withCompactBrief = (prompt: string, compact: (budget: number) => string): string =>
  `${prompt}\n\n${compact(PROMPT_LIMIT - prompt.length - 2)}`
