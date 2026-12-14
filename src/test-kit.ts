// Shared by the worker tests: real temp folders and a worker mounted on a mock Orca host.
import { mockHost, mountWorker } from 'orca/testing'
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import * as main from './worker'

main.runtime.mcpPort = 0
export const NOW = Date.UTC(2026, 11, 14, 12, 0, 0)
/** Pins the worker's clock `minutes` after NOW. */
export const at = (minutes: number) => (main.runtime.now = () => NOW + minutes * 60_000)
at(0)

const CAPS = ['workspace:read', 'agent:launch', 'settings:own', 'storage:own', 'notifications:show', 'agent:read']
const HOOKS = ['agent.launch.before', 'agent.prompt.before']
const COMMANDS = ['intake.project', 'intake.feature', 'intake.resume', 'intake.status']

let counter = 0
const created: string[] = []
/** Call from `afterEach`. */
export const cleanup = () => {
  for (const dir of created.splice(0)) rmSync(dir, { recursive: true, force: true })
  rmSync(join(tmpdir(), 'orca-intake-factory', LIST_ID.replace(/[^A-Za-z0-9_-]/g, '_')), { recursive: true, force: true })
  at(0)
}
export const folder = (files: Record<string, string>): string => {
  const dir = join(tmpdir(), `intake-factory-test-${process.pid}-${Date.now()}-${counter++}`)
  created.push(dir)
  mkdirSync(dir, { recursive: true })
  for (const [name, text] of Object.entries(files)) writeFileSync(join(dir, name), text, 'utf8')
  return dir
}

// Real Orca ids: workspace.list rows use `identity:…`, hooks and readContext `<projectId>::<path>`.
export let hookWorkspaceId = ''
/** Unique per test file: files run in parallel and each workspace id names its own kit folder. */
export const LIST_ID = `identity:wt2:local:intake-factory-test-${process.pid}`

export const mount = (path: string, settings: Record<string, unknown> = {}, hostId = 'local') => {
  hookWorkspaceId = `p1::${path}`
  return mountWorker(main, {
    hooks: HOOKS,
    commands: COMMANDS,
    host: mockHost({
      capabilities: CAPS,
      settings: settings as never,
      results: {
        'workspace.list': {
          workspaces: [{ id: LIST_ID, kind: 'worktree', name: 'app', project: 'app', projectId: 'p1', path, branch: 'main', hostId }],
          truncated: false
        },
        'workspace.readContext': { workspaceId: hookWorkspaceId, branch: 'main', displayName: 'app', terminals: [] },
        'agent.launch': { terminalId: 't9' },
        'agents.list': { agents: [] }
      }
    })
  })
}

/** An MCP tool call, as an agent makes it. */
export const call = (worker: { request(name: string, input?: never): Promise<unknown> }, name: string, args: Record<string, unknown>) =>
  worker.request('mcp.call', { name, args } as never) as Promise<string>
