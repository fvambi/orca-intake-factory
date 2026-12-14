// Decides whether a prompt starts a project setup, a feature, or neither.
import type { IntakeKind } from './factory/types.ts'

/** A prompt containing one of these never gets an intake. */
export const OPT_OUT = /\[(no-intake|skip-intake)\]|\bskip (the )?(intake|questions)\b|\bno questions\b/i

const PROJECT =
  /\b(set ?up|bootstrap|scaffold|initiali[sz]e|init|create|start|kick ?off|generate)\b[\s\S]{0,60}\b(new )?(project|app|application|repo(sitory)?|service|codebase|monorepo|website|site|api)\b|\bnew (project|app|application|repo(sitory)?|codebase)\b/i

const FEATURE =
  /\b(add|implement|build|introduce|create|support|integrate|develop|design|extend|enable|allow)\b[\s\S]{0,80}\b(feature|endpoint|page|screen|view|component|command|flow|integration|module|api|option|setting|support|button|form|report|export|import|job|notification|dashboard|webhook|ability|functionality)\b|\b(new feature|feature request|user story)\b/i

export function classifyPrompt(prompt: string): IntakeKind | null {
  if (OPT_OUT.test(prompt)) return null
  if (PROJECT.test(prompt)) return 'project'
  if (FEATURE.test(prompt)) return 'feature'
  return null
}
