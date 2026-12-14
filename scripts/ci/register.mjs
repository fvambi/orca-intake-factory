// CI-only: lets plain Node run tests written against Orca's `orca/testing` kit.
// Usage: node --experimental-strip-types --import ./scripts/ci/register.mjs --test <files>
import { register } from 'node:module'

register('./orca-testing-loader.mjs', import.meta.url)
