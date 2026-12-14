// Built-in detectors. Each reads only the snapshot, so they stay fast enough for a 2 s hook.
import type { Detector, Signal, Snapshot } from './types.ts'

const has = (s: Snapshot, ...names: string[]) => names.some((n) => s.entries.has(n))

const json = (s: Snapshot, path: string): Record<string, unknown> | null => {
  const text = s.read(path)
  if (text === null) return null
  try {
    const value: unknown = JSON.parse(text)
    return value !== null && typeof value === 'object' ? (value as Record<string, unknown>) : null
  } catch {
    return null
  }
}

const deps = (manifest: Record<string, unknown> | null, ...fields: string[]): Set<string> => {
  const names = new Set<string>()
  for (const field of fields) {
    const block = manifest?.[field]
    if (block && typeof block === 'object') for (const name of Object.keys(block)) names.add(name)
  }
  return names
}

const sig = (id: string, label: string, category: Signal['category']): Signal => ({ id, label, category })

const node: Detector = {
  id: 'node',
  detect(s) {
    const pkg = json(s, 'package.json')
    if (!pkg) return []
    const d = deps(pkg, 'dependencies', 'devDependencies', 'peerDependencies')
    const out: Signal[] = [sig('node', 'Node.js / JavaScript', 'language')]
    if (d.has('typescript') || has(s, 'tsconfig.json')) out.push(sig('typescript', 'TypeScript', 'language'))
    const frameworks: [string, string, string][] = [
      ['next', 'nextjs', 'Next.js'],
      ['nuxt', 'nuxt', 'Nuxt'],
      ['@remix-run/react', 'remix', 'Remix'],
      ['@sveltejs/kit', 'sveltekit', 'SvelteKit'],
      ['astro', 'astro', 'Astro'],
      ['react', 'react', 'React'],
      ['vue', 'vue', 'Vue'],
      ['svelte', 'svelte', 'Svelte'],
      ['@angular/core', 'angular', 'Angular'],
      ['express', 'express', 'Express'],
      ['fastify', 'fastify', 'Fastify'],
      ['@nestjs/core', 'nestjs', 'NestJS'],
      ['electron', 'electron', 'Electron'],
      ['react-native', 'react-native', 'React Native']
    ]
    for (const [dep, id, label] of frameworks) if (d.has(dep)) out.push(sig(id, label, 'framework'))
    for (const [dep, label] of [
      ['vitest', 'Vitest'],
      ['jest', 'Jest'],
      ['@playwright/test', 'Playwright'],
      ['cypress', 'Cypress']
    ] as const)
      if (d.has(dep)) out.push(sig(dep.replace(/^@|\/.*$/g, ''), label, 'testing'))
    if (pkg.workspaces || has(s, 'pnpm-workspace.yaml', 'turbo.json', 'nx.json', 'lerna.json'))
      out.push(sig('monorepo', 'JS monorepo', 'layout'))
    return out
  }
}

const php: Detector = {
  id: 'php',
  detect(s) {
    const composer = json(s, 'composer.json')
    if (!composer) return []
    const d = deps(composer, 'require', 'require-dev')
    const out: Signal[] = [sig('php', 'PHP', 'language')]
    if (d.has('laravel/framework') || has(s, 'artisan')) out.push(sig('laravel', 'Laravel', 'framework'))
    if (d.has('symfony/framework-bundle')) out.push(sig('symfony', 'Symfony', 'framework'))
    if (d.has('livewire/livewire')) out.push(sig('livewire', 'Livewire', 'framework'))
    if (d.has('inertiajs/inertia-laravel')) out.push(sig('inertia', 'Inertia', 'framework'))
    if (d.has('pestphp/pest')) out.push(sig('pest', 'Pest', 'testing'))
    else if (d.has('phpunit/phpunit')) out.push(sig('phpunit', 'PHPUnit', 'testing'))
    return out
  }
}

const python: Detector = {
  id: 'python',
  detect(s) {
    if (!has(s, 'pyproject.toml', 'requirements.txt', 'setup.py', 'Pipfile')) return []
    const text = [s.read('pyproject.toml'), s.read('requirements.txt'), s.read('Pipfile')].join('\n').toLowerCase()
    const out: Signal[] = [sig('python', 'Python', 'language')]
    for (const [needle, id, label] of [
      ['django', 'django', 'Django'],
      ['fastapi', 'fastapi', 'FastAPI'],
      ['flask', 'flask', 'Flask']
    ] as const)
      if (text.includes(needle)) out.push(sig(id, label, 'framework'))
    if (text.includes('pytest')) out.push(sig('pytest', 'pytest', 'testing'))
    if (has(s, 'uv.lock')) out.push(sig('uv', 'uv', 'tooling'))
    else if (has(s, 'poetry.lock')) out.push(sig('poetry', 'Poetry', 'tooling'))
    return out
  }
}

const simple = (id: string, label: string, files: string[], category: Signal['category'] = 'language'): Detector => ({
  id,
  detect: (s) => (has(s, ...files) ? [sig(id, label, category)] : [])
})

// A TypeScript repo without package.json (e.g. an Orca plugin). With package.json the node detector reports it.
const typescript: Detector = {
  id: 'typescript',
  detect: (s) => (has(s, 'tsconfig.json') && json(s, 'package.json') === null ? [sig('typescript', 'TypeScript', 'language')] : [])
}

const infra: Detector = {
  id: 'infra',
  detect(s) {
    const out: Signal[] = []
    if (has(s, 'Dockerfile', 'docker-compose.yml', 'docker-compose.yaml', 'compose.yml', 'compose.yaml'))
      out.push(sig('docker', 'Docker', 'infra'))
    if (has(s, '.github/')) out.push(sig('github', 'GitHub (Actions/templates)', 'infra'))
    if (has(s, '.gitlab-ci.yml')) out.push(sig('gitlab-ci', 'GitLab CI', 'infra'))
    if (has(s, 'terraform/', 'main.tf')) out.push(sig('terraform', 'Terraform', 'infra'))
    if (has(s, 'vercel.json', 'netlify.toml', 'fly.toml', 'render.yaml')) out.push(sig('paas', 'PaaS deploy config', 'infra'))
    if (has(s, 'AGENTS.md', 'CLAUDE.md', '.claude/')) out.push(sig('agent-docs', 'Agent instructions (AGENTS.md/CLAUDE.md)', 'tooling'))
    return out
  }
}

export const builtinDetectors: Detector[] = [
  node,
  php,
  python,
  typescript,
  simple('orca-plugin', 'Orca plugin', ['orca-plugin.json'], 'framework'),
  simple('rust', 'Rust', ['Cargo.toml']),
  simple('go', 'Go', ['go.mod']),
  simple('ruby', 'Ruby', ['Gemfile']),
  simple('jvm', 'Java/Kotlin (JVM)', ['pom.xml', 'build.gradle', 'build.gradle.kts']),
  simple('swift', 'Swift', ['Package.swift']),
  simple('dotnet', '.NET', ['global.json', 'Directory.Build.props']),
  simple('flutter', 'Flutter/Dart', ['pubspec.yaml']),
  infra
]
