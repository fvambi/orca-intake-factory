// Starter kit recommendations in project intakes.
import { assert, test } from 'orca/testing'
import { createIntakeFactory } from './factory'
import { DEFAULT_PIPELINE, renderPipeline } from './pipeline'
import { starterFor } from './starters'
import type { Snapshot } from './types'

const OPTIONS = { ...DEFAULT_PIPELINE, maxQuestions: 8, featureMode: 'non-trivial' as const, decisionLog: '' }
const snap = (files: Record<string, string>): Snapshot => ({
  root: '/repo',
  entries: new Set(Object.keys(files)),
  read: (p) => files[p] ?? null
})
const LARAVEL = { 'composer.json': JSON.stringify({ require: { 'laravel/framework': '^11' } }), artisan: '' }

test('the most specific stack picks the starter row', () => {
  assert.equal(starterFor(['php', 'laravel']), 'laravel')
  assert.equal(starterFor(['node', 'typescript', 'react']), 'node')
  assert.equal(starterFor(['docker', 'python']), 'python')
  assert.equal(starterFor(['docker']), 'generic')
})

test('a project intake gets the starter pack and section for the detected stack', () => {
  const brief = createIntakeFactory().build('project', snap(LARAVEL), OPTIONS)
  const starter = brief.packs.find((p) => p.id === 'project.starter')
  assert.equal(starter?.title, 'Starter kit (Laravel)')
  assert.deepEqual(
    starter?.questions.map((q) => q.id),
    ['starter.ci', 'starter.lint', 'starter.tests', 'starter.agents-md', 'starter.editorconfig']
  )
  assert.deepEqual(starter?.questions[1].options, ['Larastan (PHPStan) + Laravel Pint', 'Keep what is there', 'None'])
  assert.match(
    brief.markdown,
    /  - `starter\.ci` Which CI should the foundation lane set up\? _\(options: GitHub Actions with `shivammathur\/setup-php`/
  )
  assert.match(
    brief.markdown,
    /## Starter kit\n\nThe plan's `foundation` lane sets up the starter items the person chooses \(CI, lint and format, tests, AGENTS\.md, \.editorconfig\)\. Recommended for Laravel:\n\n- CI: GitHub Actions with `shivammathur\/setup-php`: composer install, `pint --test`, Larastan, Pest\n- Lint: Larastan \(PHPStan\)\n- Format: Laravel Pint\n- Tests: Pest with feature tests/
  )
  assert.match(brief.markdown, /A new project starts with a `foundation` lane \(the scaffold, the starter kit items the person chose/)
})

test('an empty repo sees the whole table; feature intakes and starterKit off see none', () => {
  const empty = createIntakeFactory().build('project', snap({ 'README.md': '' }), OPTIONS)
  assert.match(
    empty.markdown,
    /No stack is detected yet: recommend from this table once the stack is chosen\.\n\n\| Stack \| Lint \| Format \| Tests \| CI \|/
  )
  assert.match(empty.markdown, /\| Rust \| clippy with `-D warnings` \| rustfmt \| `cargo test` \|/)
  const feature = createIntakeFactory().build('feature', snap(LARAVEL), OPTIONS)
  assert.ok(!feature.markdown.includes('Starter kit'))
  const off = createIntakeFactory().build('project', snap(LARAVEL), { ...OPTIONS, starterKit: false })
  assert.ok(!off.markdown.includes('Starter kit'))
  assert.ok(!off.packs.some((p) => p.id === 'project.starter'))
  assert.match(
    renderPipeline('project', { ...OPTIONS, starterKit: false }),
    /`foundation` lane \(scaffold, tooling, CI, the contracts in code\)/
  )
})
