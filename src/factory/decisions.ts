// The decisions file: answers earlier intakes settled, so later intakes don't ask them again.
//   ## 2026-12-14 feature: Add CSV export
//   - [feature.base.tests] How should it be verified? → Follow the existing test style
import type { DecisionLog, IntakeKind, Question, QuestionPack } from './types.ts'

export type { DecisionLog } from './types.ts'
export type Decision = { id: string; question: string; answer: string }

/** A question's id across all packs: `<pack id>.<question id>`, unless the question id already has a dot. */
export const questionKey = (pack: Pick<QuestionPack, 'id'>, question: Pick<Question, 'id'>): string =>
  question.id.includes('.') ? question.id : `${pack.id}.${question.id}`

export function decisionsPath(decisionLog: string): string {
  return `${decisionLog.trim().replace(/\/+$/, '') || '.intake-factory'}/decisions.md`
}

const HEADING = /^## (\S+) (.*)$/
const LINE = /^- \[([^\]\n]+)\] (.*?) → (.*)$/

export function parseDecisions(markdown: string | null): DecisionLog {
  const log = new Map<string, Decision & { date: string; source: string }>()
  let date = ''
  let source = ''
  for (const line of (markdown ?? '').split('\n')) {
    const heading = HEADING.exec(line)
    if (heading) {
      ;[, date, source] = heading
      continue
    }
    const entry = LINE.exec(line)
    if (!entry) continue
    const [, id, question, answer] = entry
    // Later lines win: delete first so the map keeps the newest order.
    log.delete(id)
    log.set(id, { id, question, answer, date, source })
  }
  return log
}

const oneLine = (text: string) => text.replace(/\s+/g, ' ').trim()

export function formatDecisions(entries: Decision[], meta: { date: string; kind: IntakeKind; request?: string }): string {
  const request = meta.request ? oneLine(meta.request) : ''
  const title = request ? `${meta.kind}: ${request.length > 80 ? `${request.slice(0, 79)}…` : request}` : meta.kind
  const lines = entries.map(
    (d) => `- [${oneLine(d.id).replace(/[[\]]/g, '')}] ${oneLine(d.question).replace(/→/g, '->')} → ${oneLine(d.answer)}`
  )
  return `## ${meta.date} ${title}\n\n${lines.join('\n')}\n`
}

/** Parses the `decisions` argument of `record_decisions`. */
export function parseDecisionList(value: unknown): Decision[] {
  if (!Array.isArray(value) || !value.length) throw new Error('decisions must be a non-empty array of { id, question, answer }')
  return value.map((item, i) => {
    const d = item as Partial<Decision> | null
    if (!d || typeof d.id !== 'string' || typeof d.question !== 'string' || typeof d.answer !== 'string' || !d.id.trim() || !d.answer.trim())
      throw new Error(`decisions[${i}] needs id, question and answer`)
    return { id: d.id.trim(), question: d.question, answer: d.answer }
  })
}
