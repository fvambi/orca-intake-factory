// Runs the pure tests through the CI shim: every src/factory/*.test.ts, plus the src/*.test.ts files
// that do not need Orca's worker harness. Fails when there are none, so a renamed or moved test file
// cannot turn CI green without running anything.
import { spawnSync } from 'node:child_process'
import { readdirSync, readFileSync } from 'node:fs'

const HARNESS = /\b(mountWorker|mockHost)\b|from '\.\/test-kit'/
const tests = (dir) =>
  readdirSync(dir)
    .filter((name) => name.endsWith('.test.ts'))
    .sort()
    .map((name) => `${dir}/${name}`)

const files = [...tests('src/factory'), ...tests('src').filter((file) => !HARNESS.test(readFileSync(file, 'utf8')))]

if (files.length === 0) {
  console.error('test:ci: no test files match src/factory/*.test.ts or pure src/*.test.ts')
  process.exit(1)
}

const child = spawnSync(process.execPath, ['--experimental-strip-types', '--import', './scripts/ci/register.mjs', '--test', ...files], {
  stdio: 'inherit'
})
if (child.error) console.error(child.error)
process.exit(child.status ?? 1)
