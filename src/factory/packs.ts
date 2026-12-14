// Built-in question packs. The agent tailors and trims them after it has read the code:
// these are the topics it must settle, not a script to read out.
import type { QuestionPack } from './types.ts'

const projectBase: QuestionPack = {
  id: 'project.base',
  title: 'Project goals and scope',
  kinds: ['project'],
  order: 0,
  questions: [
    { id: 'purpose', text: 'What should this project do, and for whom? What does the first usable version include?' },
    {
      id: 'kind',
      text: 'What kind of project is it?',
      options: ['Web app', 'API / backend service', 'CLI tool', 'Library / package', 'Mobile or desktop app', 'Other']
    },
    {
      id: 'stack',
      text: 'Which language, framework and versions should it use? Any you must avoid?',
      why: 'The stack decides the scaffold, the package manager and every later convention.'
    },
    { id: 'data', text: 'What data does it store, and where (database, files, external APIs)?' },
    { id: 'auth', text: 'Does it need authentication or roles? Which provider?' },
    {
      id: 'quality',
      text: 'What quality bar applies: tests (unit/integration/e2e), linting, formatting, type checking, CI?',
      options: ['Minimal (prototype)', 'Standard (tests + lint + CI)', 'Strict (high coverage, typed, enforced in CI)']
    },
    { id: 'deploy', text: 'Where will it run and how is it deployed (local only, Docker, PaaS, cloud, app store)?' },
    { id: 'conventions', text: 'Naming, folder layout, licence, or team conventions to follow? Any repo to copy from?' }
  ]
}

const projectExisting: QuestionPack = {
  id: 'project.existing',
  title: 'Taking over an existing codebase',
  kinds: ['project'],
  order: 10,
  when: ['node', 'typescript', 'orca-plugin', 'php', 'python', 'rust', 'go', 'ruby', 'jvm', 'swift', 'dotnet', 'flutter'],
  questions: [
    { id: 'state', text: 'What state is the code in, and what should change first: run it, fix it, modernise it, or extend it?' },
    { id: 'keep', text: 'Which parts of the current setup must stay as they are (stack versions, tooling, layout)?' }
  ]
}

const featureBase: QuestionPack = {
  id: 'feature.base',
  title: 'Feature scope',
  kinds: ['feature'],
  order: 0,
  questions: [
    {
      id: 'outcome',
      text: 'What problem does this feature solve, and how will you know it works (acceptance criteria)?',
      perRequest: true
    },
    { id: 'users', text: 'Who uses it, and through which entry point (UI screen, API endpoint, command, job)?', perRequest: true },
    { id: 'scope', text: 'What is explicitly out of scope for this change?', perRequest: true },
    {
      id: 'fit',
      text: 'I found these existing patterns in the code; should the feature follow them or deliberately differ?',
      why: 'Ask this with the concrete modules and patterns you found named in the question.',
      perRequest: true
    },
    { id: 'data', text: 'Does it change the data model, a public API or a contract other code depends on?', perRequest: true },
    { id: 'edges', text: 'Which edge cases, errors, permissions or limits matter?', perRequest: true },
    {
      id: 'tests',
      text: 'How should it be verified: which tests, and is manual QA expected?',
      options: ['Follow the existing test style', 'Add e2e coverage', 'Tests first (TDD)', 'No new tests']
    },
    { id: 'delivery', text: 'Any rollout needs: feature flag, migration plan, docs, changelog?', perRequest: true }
  ]
}

const stack = (
  id: string,
  title: string,
  when: string[],
  kinds: QuestionPack['kinds'],
  questions: QuestionPack['questions']
): QuestionPack => ({
  id,
  title,
  kinds,
  when,
  order: 50,
  questions
})

export const builtinPacks: QuestionPack[] = [
  projectBase,
  projectExisting,
  featureBase,
  stack(
    'stack.js-frontend',
    'Frontend',
    ['react', 'vue', 'svelte', 'angular', 'nextjs', 'nuxt', 'remix', 'sveltekit', 'astro'],
    ['project', 'feature'],
    [
      { id: 'rendering', text: 'Rendering model: client-only, SSR, static, or mixed? Routing conventions?' },
      { id: 'ui', text: 'Component library and styling approach (Tailwind, CSS modules, design system)? Accessibility target?' },
      { id: 'state', text: 'How is state and server data managed (store, query cache, server components)?' }
    ]
  ),
  stack(
    'stack.node',
    'Node.js tooling',
    ['node'],
    ['project'],
    [
      { id: 'pm', text: 'Package manager and Node version (npm, pnpm, yarn, bun)?', options: ['pnpm', 'npm', 'yarn', 'bun'] },
      { id: 'module', text: 'ESM or CommonJS, and should TypeScript be strict?' }
    ]
  ),
  stack(
    'stack.laravel',
    'Laravel',
    ['laravel'],
    ['project', 'feature'],
    [
      { id: 'frontend', text: 'Frontend approach: Blade, Livewire, Inertia (Vue/React), or API only?' },
      { id: 'db', text: 'Database and queue drivers (MySQL/Postgres/SQLite; database/Redis queues)?' },
      { id: 'tests', text: 'Pest or PHPUnit, and should features ship with feature tests?' },
      { id: 'packages', text: 'First-party packages to use (Sanctum, Horizon, Filament, Pennant…)?' }
    ]
  ),
  stack(
    'stack.python',
    'Python',
    ['python'],
    ['project'],
    [
      { id: 'env', text: 'Python version and environment manager (uv, Poetry, pip)?', options: ['uv', 'Poetry', 'pip + venv'] },
      { id: 'typing', text: 'Type checking (mypy/pyright) and lint/format tools (ruff, black)?' }
    ]
  ),
  stack(
    'stack.api',
    'Backend API',
    ['express', 'fastify', 'nestjs', 'django', 'fastapi', 'flask', 'laravel', 'symfony', 'go', 'rust'],
    ['feature'],
    [
      { id: 'contract', text: 'API style and contract (REST, GraphQL, RPC)? Versioning and backwards compatibility?' },
      { id: 'perf', text: 'Expected load, latency or pagination limits for this endpoint?', perRequest: true }
    ]
  ),
  stack(
    'stack.mobile',
    'Mobile',
    ['react-native', 'flutter', 'swift'],
    ['project', 'feature'],
    [
      { id: 'platforms', text: 'Which platforms and minimum OS versions?' },
      { id: 'offline', text: 'Offline behaviour and push notifications?' }
    ]
  ),
  stack(
    'stack.docker',
    'Containers',
    ['docker'],
    ['project'],
    [{ id: 'dev', text: 'Should local development run in Docker, or only production?' }]
  ),
  stack(
    'stack.monorepo',
    'Monorepo',
    ['monorepo'],
    ['project', 'feature'],
    [{ id: 'package', text: 'Which package(s) does this belong in, or should it be a new one?', perRequest: true }]
  )
]
