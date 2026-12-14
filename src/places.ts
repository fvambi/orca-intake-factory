// Where a path an agent names lives, and what the plugin may read or write there. Agents of another
// Orca instance may call this worker's MCP server, so a local git folder Orca doesn't know still counts.
import { appendFileSync, existsSync, mkdirSync, readFileSync, statSync } from 'node:fs'
import { dirname, isAbsolute, join, relative, resolve } from 'node:path'
import { decisionsPath } from './factory/decisions.ts'

export type Workspace = { id: string; path: string; hostId: string | null }

/** `root` is a folder on this machine the plugin may read and write; null when it may not. */
export type Place = { root: string | null; workspace: Workspace | null }

const WSL = /^(\\\\wsl\.localhost\\|\\\\wsl\$\\|\/\/wsl\.localhost\/)/i

/** The plugin reads files on this machine only: SSH, runtime and WSL workspaces are remote. */
export const isLocal = (w: Workspace | null): w is Workspace =>
  !!w && (w.hostId === 'local' || w.hostId === null) && !WSL.test(w.path) && process.platform !== 'win32'

const isGitFolder = (path: string): boolean => {
  try {
    return statSync(path).isDirectory() && existsSync(join(path, '.git'))
  } catch {
    return false
  }
}

/** `workspace` is the Orca workspace holding `path`, if any. */
export function placeOf(path: string, workspace: Workspace | null): Place {
  if (workspace) return { root: isLocal(workspace) ? workspace.path : null, workspace }
  const local = process.platform !== 'win32' && isAbsolute(path) && !WSL.test(path) && isGitFolder(path)
  return { root: local ? resolve(path) : null, workspace: null }
}

/** `relativePath` under `root`, or null when it would leave it. */
export function inside(root: string, relativePath: string): string | null {
  const full = resolve(root, relativePath)
  const rel = relative(root, full)
  return rel && !rel.startsWith('..') && !isAbsolute(rel) ? full : null
}

/** The git dir that holds `info/exclude`: a worktree's `.git` file points at it through `commondir`. */
const commonGitDir = (root: string): string | null => {
  const dotGit = join(root, '.git')
  try {
    if (statSync(dotGit).isDirectory()) return dotGit
    const gitdir = /^gitdir:\s*(.+)$/m.exec(readFileSync(dotGit, 'utf8'))?.[1].trim()
    if (!gitdir) return null
    const dir = resolve(root, gitdir)
    const common = existsSync(join(dir, 'commondir')) ? readFileSync(join(dir, 'commondir'), 'utf8').trim() : '.'
    return resolve(dir, common)
  } catch {
    return null
  }
}

/** Adds `entry` to the repository's `.git/info/exclude` unless it is there. Best effort. */
export function excludeFromGit(root: string, entry: string): void {
  const gitDir = commonGitDir(root)
  if (!gitDir) return
  const file = join(gitDir, 'info', 'exclude')
  try {
    const current = existsSync(file) ? readFileSync(file, 'utf8') : ''
    if (current.split('\n').some((line) => line.trim() === entry || line.trim() === `/${entry}`)) return
    mkdirSync(dirname(file), { recursive: true })
    appendFileSync(file, `${current && !current.endsWith('\n') ? '\n' : ''}${entry}\n`, 'utf8')
  } catch {
    // A read-only git dir only means the folder may show up as untracked.
  }
}

const LEGACY_DECISIONS = '.intake-factory/decisions.md'
const MAX_DECISIONS = 256 * 1024

/**
 * Where the workspace's decisions live. A decision log folder is part of the repository, shared
 * through git. Without one they go to the git common dir, which every worktree of the repository
 * shares and git never commits; outside git, to the git-excluded `.intake-factory/` folder.
 */
export function decisionsFile(root: string, decisionLog: string): string | null {
  if (decisionLog.trim()) return inside(root, decisionsPath(decisionLog))
  const gitDir = commonGitDir(root)
  return gitDir ? join(gitDir, 'intake-factory', 'decisions.md') : join(root, LEGACY_DECISIONS)
}

const readSmall = (file: string | null): string => {
  try {
    return file && statSync(file).size <= MAX_DECISIONS ? readFileSync(file, 'utf8') : ''
  } catch {
    return ''
  }
}

/** The decisions file's text, after this worktree's own `.intake-factory/decisions.md` from 0.2 previews. */
export function readDecisions(root: string, decisionLog: string): string {
  const file = decisionsFile(root, decisionLog)
  const legacy = join(root, LEGACY_DECISIONS)
  return [file === legacy ? '' : readSmall(legacy), readSmall(file)].filter(Boolean).join('\n')
}

/** Appends a decisions block to the workspace's decisions file and returns the file's path. */
export function appendDecisions(root: string, decisionLog: string, markdown: string): string {
  const file = decisionsFile(root, decisionLog)
  if (!file) throw new Error(`The decision log folder "${decisionLog}" is outside the workspace`)
  mkdirSync(dirname(file), { recursive: true })
  const fresh = !existsSync(file)
  appendFileSync(file, `${fresh ? '# Decisions (Intake Factory)\n\n' : '\n'}${markdown}`, 'utf8')
  if (file === join(root, LEGACY_DECISIONS)) excludeFromGit(root, '.intake-factory/')
  return file
}
