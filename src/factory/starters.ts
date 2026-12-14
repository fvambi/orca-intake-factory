// Concrete starter recommendations per stack: what a project's foundation lane sets up when the
// person agrees. Keyed by the detector signal that picks the row.
import type { QuestionPack } from './types.ts'

export type Starter = { label: string; lint: string; format: string; test: string; ci: string }

export const STARTERS = {
  laravel: {
    label: 'Laravel',
    lint: 'Larastan (PHPStan)',
    format: 'Laravel Pint',
    test: 'Pest with feature tests',
    ci: 'GitHub Actions with `shivammathur/setup-php`: composer install, `pint --test`, Larastan, Pest'
  },
  php: {
    label: 'PHP',
    lint: 'PHPStan',
    format: 'PHP-CS-Fixer',
    test: 'Pest or PHPUnit',
    ci: 'GitHub Actions with `shivammathur/setup-php`: composer install, PHPStan, tests'
  },
  node: {
    label: 'Node.js / TypeScript',
    lint: 'ESLint (typescript-eslint for TypeScript)',
    format: 'Prettier',
    test: 'Vitest',
    ci: 'GitHub Actions with `actions/setup-node` and the package manager cache: lint, type check, tests'
  },
  python: {
    label: 'Python',
    lint: 'Ruff, plus mypy or pyright for types',
    format: 'Ruff format',
    test: 'pytest',
    ci: 'GitHub Actions with `actions/setup-python` and `astral-sh/setup-uv`: `ruff check`, `ruff format --check`, pytest'
  },
  rust: {
    label: 'Rust',
    lint: 'clippy with `-D warnings`',
    format: 'rustfmt',
    test: '`cargo test`',
    ci: 'GitHub Actions with `dtolnay/rust-toolchain`: `cargo fmt --check`, `cargo clippy`, `cargo test`'
  },
  go: {
    label: 'Go',
    lint: 'golangci-lint',
    format: 'gofmt / goimports',
    test: '`go test -race ./...`',
    ci: 'GitHub Actions with `actions/setup-go` and `golangci/golangci-lint-action`'
  },
  ruby: {
    label: 'Ruby',
    lint: 'RuboCop',
    format: 'RuboCop layout cops',
    test: 'RSpec or Minitest',
    ci: 'GitHub Actions with `ruby/setup-ruby` (bundler cache): RuboCop, tests'
  },
  jvm: {
    label: 'Java / Kotlin',
    lint: 'Checkstyle, or detekt for Kotlin',
    format: 'Spotless (google-java-format or ktlint)',
    test: 'JUnit 5',
    ci: 'GitHub Actions with `actions/setup-java` and the Gradle or Maven wrapper'
  },
  swift: {
    label: 'Swift',
    lint: 'SwiftLint',
    format: 'swift-format',
    test: 'Swift Testing or XCTest',
    ci: 'GitHub Actions on a macOS runner: `swift build` and `swift test` (or `xcodebuild test`)'
  },
  dotnet: {
    label: '.NET',
    lint: '.NET analyzers with warnings as errors',
    format: '`dotnet format`',
    test: 'xUnit',
    ci: 'GitHub Actions with `actions/setup-dotnet`: build, `dotnet format --verify-no-changes`, `dotnet test`'
  },
  flutter: {
    label: 'Flutter / Dart',
    lint: '`flutter_lints` (`flutter analyze`)',
    format: '`dart format`',
    test: '`flutter test`',
    ci: 'GitHub Actions with `subosito/flutter-action`: analyze, format check, tests'
  },
  generic: {
    label: 'any stack',
    lint: "the stack's standard linter",
    format: "the stack's standard formatter",
    test: "the stack's standard test runner",
    ci: 'GitHub Actions running lint, format check and tests on every push and pull request'
  }
} satisfies Record<string, Starter>

export type StarterId = keyof typeof STARTERS

/** Signal ids that pick a row, most specific first: Laravel is PHP, TypeScript is Node. */
const PICK: [string, StarterId][] = [
  ['laravel', 'laravel'],
  ['php', 'php'],
  ['typescript', 'node'],
  ['node', 'node'],
  ['python', 'python'],
  ['rust', 'rust'],
  ['go', 'go'],
  ['ruby', 'ruby'],
  ['jvm', 'jvm'],
  ['swift', 'swift'],
  ['dotnet', 'dotnet'],
  ['flutter', 'flutter']
]

export function starterFor(signalIds: readonly string[]): StarterId {
  return PICK.find(([signal]) => signalIds.includes(signal))?.[1] ?? 'generic'
}

export function starterPack(signalIds: readonly string[]): QuestionPack {
  const row: Starter = STARTERS[starterFor(signalIds)]
  return {
    id: 'project.starter',
    title: `Starter kit (${row.label})`,
    kinds: ['project'],
    order: 60,
    questions: [
      { id: 'starter.ci', text: 'Which CI should the foundation lane set up?', options: [row.ci, 'None for now'] },
      { id: 'starter.lint', text: 'Which lint and format tools?', options: [`${row.lint} + ${row.format}`, 'Keep what is there', 'None'] },
      { id: 'starter.tests', text: 'Which test runner, and which first tests?', options: [row.test, 'None for now'] },
      { id: 'starter.agents-md', text: 'Write an AGENTS.md with build, test and convention notes for agents?', options: ['Yes', 'No'] },
      { id: 'starter.editorconfig', text: 'Add an .editorconfig?', options: ['Yes', 'No'] }
    ]
  }
}

/** The brief's Starter kit section: the detected stack's row, or the whole table when none is known yet. */
export function renderStarterKit(signalIds: readonly string[]): string {
  const id = starterFor(signalIds)
  const intro =
    "## Starter kit\n\nThe plan's `foundation` lane sets up the starter items the person chooses (CI, lint and format, tests, AGENTS.md, .editorconfig)."
  if (id !== 'generic') {
    const row = STARTERS[id]
    return `${intro} Recommended for ${row.label}:\n\n- CI: ${row.ci}\n- Lint: ${row.lint}\n- Format: ${row.format}\n- Tests: ${row.test}`
  }
  const rows = Object.values(STARTERS).map((r: Starter) => `| ${r.label} | ${r.lint} | ${r.format} | ${r.test} | ${r.ci} |`)
  return `${intro} No stack is detected yet: recommend from this table once the stack is chosen.\n\n| Stack | Lint | Format | Tests | CI |\n| --- | --- | --- | --- | --- |\n${rows.join('\n')}`
}
