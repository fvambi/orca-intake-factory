// The decisions file format, and how recorded decisions shape the next brief.
import { assert, test } from 'orca/testing'
import { decisionsPath, formatDecisions, parseDecisions } from './decisions'
import { createIntakeFactory } from './factory'
import { DEFAULT_PIPELINE } from './pipeline'
import type { Snapshot } from './types'

const OPTIONS = { ...DEFAULT_PIPELINE, maxQuestions: 8, featureMode: 'non-trivial' as const, decisionLog: '' }

test('decisions live in the decision log folder, or in .intake-factory', () => {
  assert.equal(decisionsPath(''), '.intake-factory/decisions.md')
  assert.equal(decisionsPath('docs/intake/'), 'docs/intake/decisions.md')
})

test('formatted decisions parse back, and a later line for the same id wins', () => {
  const first = formatDecisions(
    [
      { id: 'stack.laravel.tests', question: 'Pest or PHPUnit?', answer: 'Pest' },
      { id: 'adhoc.queue', question: 'Which queue → driver?', answer: 'Redis → Horizon' }
    ],
    { date: '2026-12-01', kind: 'project', request: 'Set up\nthe invoices app' }
  )
  assert.equal(
    first,
    '## 2026-12-01 project: Set up the invoices app\n\n- [stack.laravel.tests] Pest or PHPUnit? → Pest\n- [adhoc.queue] Which queue -> driver? → Redis → Horizon\n'
  )
  const second = formatDecisions([{ id: 'stack.laravel.tests', question: 'Pest or PHPUnit?', answer: 'PHPUnit' }], {
    date: '2026-12-09',
    kind: 'feature'
  })
  const log = parseDecisions(`# Decisions\n\n${first}\n${second}`)
  assert.deepEqual(
    [...log.values()],
    [
      {
        id: 'adhoc.queue',
        question: 'Which queue -> driver?',
        answer: 'Redis → Horizon',
        date: '2026-12-01',
        source: 'project: Set up the invoices app'
      },
      { id: 'stack.laravel.tests', question: 'Pest or PHPUnit?', answer: 'PHPUnit', date: '2026-12-09', source: 'feature' }
    ]
  )
  assert.equal(parseDecisions(null).size, 0)
})

test('a long request is cut to 80 characters in the heading', () => {
  const heading = formatDecisions([], { date: '2026-12-01', kind: 'feature', request: 'x'.repeat(100) }).split('\n')[0]
  assert.equal(heading, `## 2026-12-01 feature: ${'x'.repeat(79)}…`)
})

const snap = (files: Record<string, string>): Snapshot => ({
  root: '/repo',
  entries: new Set(Object.keys(files)),
  read: (p) => files[p] ?? null
})

test('settled questions leave the brief and show under Already settled; per-request ones stay', () => {
  const decisions = parseDecisions(
    formatDecisions(
      [
        { id: 'feature.base.tests', question: 'How should it be verified?', answer: 'Follow the existing test style' },
        { id: 'feature.base.scope', question: 'What is out of scope?', answer: 'Billing' },
        { id: 'adhoc.flags', question: 'Feature flags?', answer: 'Pennant' }
      ],
      { date: '2026-12-01', kind: 'feature' }
    )
  )
  const brief = createIntakeFactory().build('feature', snap({ 'go.mod': '' }), { ...OPTIONS, decisions })
  const ids = brief.packs.flatMap((p) => p.questions.map((q) => q.id))
  assert.ok(!ids.includes('tests'))
  assert.ok(ids.includes('scope'))
  assert.deepEqual(
    brief.settled.map((d) => d.id),
    ['feature.base.tests', 'adhoc.flags']
  )
  assert.match(
    brief.markdown,
    /## Already settled\n\nEarlier intakes decided these; do not ask them again unless the request changes them\.\n\n- `feature\.base\.tests` How should it be verified\? → \*\*Follow the existing test style\*\* _\(2026-12-01\)_\n- `adhoc\.flags` Feature flags\? → \*\*Pennant\*\*/
  )
  assert.match(brief.markdown, /  - `feature\.base\.scope` What is explicitly out of scope/)
  assert.match(brief.markdown, /call the `record_decisions` tool/)
})
