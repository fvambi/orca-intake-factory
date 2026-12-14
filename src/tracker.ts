// Keeps the runs in plugin storage, shows them in the status bar, and watches for stalls.
import type { JsonValue, OrcaWorkerApi } from 'orca/worker'
import type { ServerState } from './mcp.ts'
import type { Settings } from './settings.ts'
import {
  applyUpdate,
  budgetWarnings,
  capRuns,
  GATES,
  isActive,
  runKey,
  statusBarText,
  type RunBase,
  type RunState,
  type RunUpdate
} from './runs.ts'

const STORAGE_KEY = 'runs'
const POLL_MS = 15_000
/** A conductor's terminal may be gone for a moment around a launch; only judge older reports. */
const GRACE_MS = 2 * 60_000

export type Tracker = ReturnType<typeof createTracker>

export function createTracker(orca: OrcaWorkerApi, deps: { settings(): Promise<Settings>; now(): number; port: number }) {
  let runs: RunState[] | null = null
  let queue: Promise<unknown> = Promise.resolve()
  let stalled = new Set<string>()
  let server: ServerState = { kind: 'starting' }
  const notified = new Set<string>()
  let timer: ReturnType<typeof setInterval> | null = null
  let barError: string | null = null

  const load = async (): Promise<RunState[]> => {
    if (runs) return runs
    const stored = await orca.storage.get(STORAGE_KEY).catch(() => null)
    runs = Array.isArray(stored) ? (stored as unknown as RunState[]) : []
    return runs
  }

  /** One writer at a time: MCP calls arrive concurrently and each rewrites the whole list. */
  const serial = <T>(work: () => Promise<T>): Promise<T> => {
    const next = queue.then(work, work)
    queue = next.catch(() => undefined)
    return next
  }

  const notifyOnce = (key: string, title: string, body: string) => {
    if (notified.has(key)) return
    notified.add(key)
    void orca.host.call('notifications.show', { title, body }).catch(() => undefined)
  }

  const serverLine = (): string | null => {
    switch (server.kind) {
      case 'listening':
        return `MCP server: listening on 127.0.0.1:${deps.port}`
      case 'shared':
        return `MCP server: shared with another Orca (pid ${server.pid ?? 'unknown'})`
      case 'blocked':
        return `MCP server: port ${deps.port} is taken by another program; tools are off`
      default:
        return null
    }
  }

  const refresh = async () => {
    const bar = statusBarText(await load(), deps.now(), { stalled, server: serverLine(), serverBlocked: server.kind === 'blocked' })
    await orca.host.call('statusBar.update', { id: 'intake', ...bar }).then(
      () => {
        barError = null
      },
      (error: unknown) => {
        const message = error instanceof Error ? error.message : String(error)
        if (message !== barError) orca.log(`status bar update failed: ${message}`)
        barError = message
      }
    )
  }

  /**
   * True when Orca lists no agent in the run's workspace (a plain shell left behind does not count):
   * the conductor's session is gone.
   * An idle conductor (`done`) is normal: it ends its turn while lanes work and Orca wakes it.
   */
  const conductorGone = async (run: RunState): Promise<boolean> => {
    if (!run.workspaceId) return false
    try {
      const { agents } = await orca.host.call('agents.list', { workspaceId: run.workspaceId })
      return !agents.some((a) => a.agent !== null)
    } catch {
      return false
    }
  }

  const poll = async () => {
    const s = await deps.settings()
    const now = deps.now()
    const next = new Set<string>()
    for (const run of (await load()).filter(isActive)) {
      if (GATES.has(run.phase)) continue
      const quiet = now - run.updatedAt
      // During the intake the person is the one answering, so only a vanished conductor counts.
      const late = run.phase !== 'intake' && quiet > s.stallMinutes * 60_000
      if (late || (quiet > GRACE_MS && (await conductorGone(run)))) next.add(run.key)
      for (const warning of budgetWarnings(run, s, now))
        notifyOnce(`${run.key}|${warning}`, `Intake Factory: ${run.slug} is over budget`, warning)
    }
    stalled = next
    for (const key of stalled) {
      const run = runs?.find((r) => r.key === key)
      if (run)
        notifyOnce(
          `${key}|stalled|${run.updatedAt}`,
          `Intake Factory: ${run.slug} has stalled`,
          `No progress since ${new Date(run.updatedAt).toLocaleTimeString()}. Run "Intake Factory: Resume the last run here" in ${run.workspacePath}.`
        )
    }
    await refresh()
  }

  return {
    list: load,
    get: async (workspacePath: string, slug: string) => (await load()).find((r) => r.key === runKey(workspacePath, slug)) ?? null,
    isStalled: (key: string) => stalled.has(key),
    server: () => server,
    serverLine,
    update(base: RunBase, update: RunUpdate): Promise<{ state: RunState; warnings: string[] }> {
      return serial(async () => {
        const all = await load()
        const key = runKey(base.workspacePath, base.slug)
        const now = deps.now()
        const state = applyUpdate(all.find((r) => r.key === key) ?? null, base, update, now)
        runs = capRuns([...all.filter((r) => r.key !== key), state])
        await orca.storage.set(STORAGE_KEY, runs as unknown as JsonValue)
        stalled.delete(key)
        const s = await deps.settings()
        const warnings = budgetWarnings(state, s, now)
        for (const warning of warnings) notifyOnce(`${key}|${warning}`, `Intake Factory: ${state.slug} is over budget`, warning)
        await refresh()
        return { state, warnings }
      })
    },
    setServer(next: ServerState) {
      server = next
      if (next.kind === 'blocked')
        notifyOnce(
          'server-blocked',
          'Intake Factory',
          `Port ${deps.port} is taken by another program; Intake Factory's MCP tools are off until it is free.`
        )
      void refresh()
    },
    poll,
    start() {
      void refresh()
      timer = setInterval(() => void poll().catch((e) => orca.log(`poll failed: ${String(e)}`)), POLL_MS)
      ;(timer as unknown as { unref?: () => void }).unref?.()
    },
    stop() {
      if (timer) clearInterval(timer)
      timer = null
    }
  }
}
