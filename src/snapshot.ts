// Reads a folder into the factory's Snapshot: top-level entries plus small files on demand.
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { relative, resolve } from 'node:path'
import type { Snapshot } from './factory/types.ts'

const MAX_FILE_BYTES = 256 * 1024
const MAX_ENTRIES = 500

export function readSnapshot(root: string): Snapshot {
  const entries = new Set<string>()
  try {
    for (const entry of readdirSync(root, { withFileTypes: true }).slice(0, MAX_ENTRIES))
      entries.add(entry.isDirectory() ? `${entry.name}/` : entry.name)
  } catch {
    // A missing or unreadable folder reads as empty; the agent still analyses it itself.
  }
  const cache = new Map<string, string | null>()
  return {
    root,
    entries,
    read(relativePath) {
      if (cache.has(relativePath)) return cache.get(relativePath) ?? null
      let text: string | null = null
      const full = resolve(root, relativePath)
      // Never read outside the workspace, whatever a detector or config asks for.
      if (!relative(root, full).startsWith('..')) {
        try {
          const stat = statSync(full)
          if (stat.isFile() && stat.size <= MAX_FILE_BYTES) text = readFileSync(full, 'utf8')
        } catch {
          text = null
        }
      }
      cache.set(relativePath, text)
      return text
    }
  }
}

/** A stand-in when Orca cannot say which folder an agent runs in. */
export const unknownSnapshot = (): Snapshot => ({
  root: 'the current workspace',
  entries: new Set(['(not inspected)']),
  read: () => null
})
