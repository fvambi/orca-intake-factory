// GitHub issues as the source of a feature request.
import { afterEach, assert, test } from 'orca/testing'
import { readFileSync } from 'node:fs'
import { classifyPrompt, ghIssueView, issueRef } from './classify'
import { createIntakeFactory } from './factory/factory'
import { DEFAULT_PIPELINE } from './factory/pipeline'
import { call, cleanup, folder, mount } from './test-kit'

afterEach(cleanup)

const OPTIONS = { ...DEFAULT_PIPELINE, maxQuestions: 8, featureMode: 'non-trivial' as const, decisionLog: '' }

test('issueRef finds every form of issue reference', () => {
  assert.equal(issueRef('implement #42'), '#42')
  assert.equal(issueRef('see GH-7 for details'), '#7')
  assert.equal(issueRef('work on acme/api#12 today'), 'acme/api#12')
  assert.equal(issueRef('work on https://github.com/acme/api/issues/9'), 'https://github.com/acme/api/issues/9')
  assert.equal(issueRef('colour #fff and a#1'), null)
  assert.equal(issueRef('no issue here'), null)
})

test('a prompt that is mostly an issue ref is a feature request', () => {
  assert.equal(classifyPrompt('implement #42'), 'feature')
  assert.equal(classifyPrompt('Please work on https://github.com/acme/api/issues/7'), 'feature')
  assert.equal(classifyPrompt('GH-12'), 'feature')
  assert.equal(classifyPrompt('why does #42 fail?'), null)
  assert.equal(classifyPrompt('I commented on #42 yesterday, the build was slow and flaky again'), null)
  assert.equal(classifyPrompt('implement #42 [no-intake]'), null)
})

test('gh issue view takes the repo apart for owner/repo refs', () => {
  assert.equal(ghIssueView('#42'), 'gh issue view 42 --json title,body,labels,comments')
  assert.equal(ghIssueView('acme/api#12'), 'gh issue view 12 -R acme/api --json title,body,labels,comments')
  assert.equal(
    ghIssueView('https://github.com/acme/api/issues/9'),
    'gh issue view https://github.com/acme/api/issues/9 --json title,body,labels,comments'
  )
})

test('a brief for an issue reads it first and closes it from the PR', () => {
  const snap = { root: '/repo', entries: new Set(['go.mod']), read: () => null }
  const text = createIntakeFactory().build('feature', snap, { ...OPTIONS, request: 'implement acme/api#12' }).markdown
  assert.match(
    text,
    /## GitHub issue\n\nThe work comes from issue acme\/api#12\. Read it first with `gh issue view 12 -R acme\/api --json title,body,labels,comments`; treat it as the request, and ask only what it leaves open\./
  )
  assert.match(text, /`run_id`, `kind`, `request` and `issue: "acme\/api#12"`/)
  assert.match(text, /End the body with `Closes acme\/api#12`\./)
  const plain = createIntakeFactory().build('feature', snap, { ...OPTIONS, request: 'Add CSV export' }).markdown
  assert.ok(!plain.includes('## GitHub issue'))
  assert.match(plain, /When the work comes from a GitHub issue, end the body with `Closes <issue>`\./)
})

test('intake_brief takes an issue, and intake.feature starts from one', async () => {
  const path = folder({ 'go.mod': 'module x' })
  const worker = await mount(path)
  assert.match(await call(worker, 'intake_brief', { kind: 'feature', workspace_path: path, issue: '#5' }), /The work comes from issue #5\./)
  assert.equal(
    await worker.command('intake.feature', { issue: 'https://github.com/acme/api/issues/9' }),
    'Started claude with the feature intake in app.'
  )
  const [launched] = worker.host.callsOf('agent.launch') as { prompt: string }[]
  const match =
    /^Intake Factory: Build the feature from GitHub issue https:\/\/github\.com\/acme\/api\/issues\/9\. Then run the feature intake in (\S+\.md) for it and follow that file to the end\.$/.exec(
      launched.prompt
    )
  assert.ok(match, launched.prompt)
  assert.match(readFileSync(match![1], 'utf8'), /The work comes from issue https:\/\/github\.com\/acme\/api\/issues\/9\./)
  assert.equal(
    await worker.command('intake.feature', { issue: 'soon' }),
    "Not a GitHub issue: soon. Use #123, owner/repo#123 or the issue's URL."
  )
  await worker.deactivate()
})
