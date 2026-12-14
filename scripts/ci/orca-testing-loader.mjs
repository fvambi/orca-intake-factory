// Module-customization hook for CI. Maps `orca/testing` to the local stand-in and resolves
// extensionless relative imports (`./factory`) to `.ts` files, the way `orca plugin test` does.
import { existsSync, statSync } from 'node:fs'
import { extname } from 'node:path'
import { fileURLToPath } from 'node:url'

const ORCA_TESTING = new URL('./orca-testing.mjs', import.meta.url).href

const isFile = (url) => {
  const path = fileURLToPath(url)
  return existsSync(path) && statSync(path).isFile()
}

export async function resolve(specifier, context, nextResolve) {
  if (specifier === 'orca/testing') return { url: ORCA_TESTING, shortCircuit: true }
  const relative = specifier.startsWith('./') || specifier.startsWith('../')
  if (relative && extname(specifier) === '' && context.parentURL?.startsWith('file:')) {
    for (const suffix of ['.ts', '/index.ts']) {
      const url = new URL(specifier + suffix, context.parentURL)
      if (isFile(url)) return { url: url.href, shortCircuit: true }
    }
  }
  return nextResolve(specifier, context)
}
