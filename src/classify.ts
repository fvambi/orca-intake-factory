// Decides whether a prompt starts a project setup, a feature, or neither.
import type { IntakeKind } from './factory/types.ts'

/** A prompt containing one of these never gets an intake. */
export const OPT_OUT = /\[(no-intake|skip-intake)\]|\bskip (the )?(intake|questions)\b|\bno questions\b/i

const PROJECT =
  /\b(set ?up|bootstrap|scaffold|initiali[sz]e|init|create|start|kick ?off|generate)\b[\s\S]{0,60}\b(new )?(project|app|application|repo(sitory)?|service|codebase|monorepo|website|site|api)\b|\bnew (project|app|application|repo(sitory)?|codebase)\b/i

const FEATURE =
  /\b(add|implement|build|introduce|create|support|integrate|develop|design|extend|enable|allow)\b[\s\S]{0,80}\b(feature|endpoint|page|screen|view|component|command|flow|integration|module|api|option|setting|support|button|form|report|export|import|job|notification|dashboard|webhook|ability|functionality)\b|\b(new feature|feature request|user story)\b/i

const ISSUE_REFS: [RegExp, (m: RegExpExecArray) => string][] = [
  [/https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/issues\/\d+/i, (m) => m[0]],
  [/(?<![\w/.-])([\w.-]+\/[\w.-]+)#(\d+)\b/, (m) => `${m[1]}#${m[2]}`],
  [/\bGH-(\d+)\b/i, (m) => `#${m[1]}`],
  [/(?<![\w&/#])#(\d+)\b/, (m) => `#${m[1]}`]
]

function findIssue(prompt: string): { ref: string; match: string } | null {
  for (const [pattern, ref] of ISSUE_REFS) {
    const m = pattern.exec(prompt)
    if (m) return { ref: ref(m), match: m[0] }
  }
  return null
}

/** A GitHub issue the prompt names: `#123`, `GH-123` (as `#123`), `owner/repo#123` or the issue's URL. */
export const issueRef = (prompt: string): string | null => findIssue(prompt)?.ref ?? null

const WORK_ON = /^(please\s+)?(implement|build|work on|do|tackle|start( on)?|pick up|take( on)?|handle|deliver|ship|solve|resolve|address|complete|finish)\b/i

/** "implement #42", "work on https://github.com/o/r/issues/7": the issue is the request. */
function isIssueRequest(prompt: string): boolean {
  const issue = findIssue(prompt)
  if (!issue) return false
  const rest = prompt.replace(issue.match, ' ').replace(/\s+/g, ' ').trim()
  if (rest.endsWith('?')) return false
  const words = rest.split(' ').filter((w) => /\w/.test(w))
  return words.length === 0 || (words.length <= 6 && WORK_ON.test(rest))
}

export function classifyPrompt(prompt: string): IntakeKind | null {
  if (OPT_OUT.test(prompt)) return null
  if (PROJECT.test(prompt)) return 'project'
  if (FEATURE.test(prompt)) return 'feature'
  if (isIssueRequest(prompt)) return 'feature'
  return null
}

/** The `gh issue view` command for an issue ref. */
export function ghIssueView(ref: string): string {
  const repo = /^([\w.-]+\/[\w.-]+)#(\d+)$/.exec(ref)
  const target = repo ? `${repo[2]} -R ${repo[1]}` : ref.replace(/^#/, '')
  return `gh issue view ${target} --json title,body,labels,comments`
}
