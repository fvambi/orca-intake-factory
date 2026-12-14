// Runs every src/factory/*.test.ts through the CI shim, and fails when there are none,
// so a renamed or moved test file cannot turn CI green without running anything.
import { spawnSync } from 'node:child_process'
import { readdirSync } from 'node:fs'

const DIR = 'src/factory'
const files = readdirSync(DIR)
  .filter((name) => name.endsWith('.test.ts'))
  .sort()
  .map((name) => `${DIR}/${name}`)

if (files.length === 0) {
  console.error(`test:ci: no test files match ${DIR}/*.test.ts`)
  process.exit(1)
}

const child = spawnSync(process.execPath, ['--experimental-strip-types', '--import', './scripts/ci/register.mjs', '--test', ...files], {
  stdio: 'inherit'
})
if (child.error) console.error(child.error)
process.exit(child.status ?? 1)
