// Intake Factory: makes every agent Orca launches analyse the project, ask the person questions,
// and only then build. Orca transpiles this file when it loads: no build step.
import type { OrcaWorkerApi } from 'orca/worker'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { createIntakeFactory, packFromLines, packsFromRepoConfig, type IntakeFactory } from './factory/factory.ts'
import { renderCompactBrief, renderSessionProtocol, withCompactBrief } from './factory/brief.ts'
import type { IntakeKind, IntakeOptions, Snapshot } from './factory/types.ts'
import { decisionsPath, formatDecisions, parseDecisions } from './factory/decisions.ts'
import { appendDecisions, isLocal, readDecisions, placeOf, type Place, type Workspace } from './places.ts'
import { createRoleRegistry, ROLE_HEADING } from './factory/roles.ts'
import { parseTag } from './factory/tags.ts'
import { classifyPrompt, issueRef, OPT_OUT } from './classify.ts'
import { readSnapshot, unknownSnapshot } from './snapshot.ts'
import { insertAfterExecutable, shellQuote, splitPrompt, withPrompt } from './command.ts'
import { DEFAULTS, VERSION, type Settings } from './settings.ts'
import { startMcpServer } from './mcp.ts'
import { intakeTools, MCP_NAME, MCP_PORT, mcpInstructions } from './agent-mcp.ts'
import { createTracker, type Tracker } from './tracker.ts'
import { budgetWarnings, duration, isActive, phaseText, runKey, runSummary, type RunState } from './runs.ts'
import { renderResumeBrief } from './factory/resume.ts'

export const MARKER = 'Intake Factory'
export const REPO_CONFIG = '.intake-factory.json'

const roles = createRoleRegistry()

/** The kit folder for a workspace id (or any other key): one per workspace, rewritten on every use. */
const kitDir = (key: string): string => {
  const dir = join(tmpdir(), 'orca-intake-factory', key.replace(/[^A-Za-z0-9_-]/g, '_'))
  mkdirSync(dir, { recursive: true })
  return dir
}

type Kit = { protocol: string; project: string; feature: string }

/** Agents whose CLI takes `--append-system-prompt`. */
const SYSTEM_PROMPT_AGENTS = new Set(['claude'])

let mcp: { close(): void } | null = null
let tracker: Tracker | null = null

/** Tests set `mcpPort` to 0 so mounting the worker starts no server, and pin the clock. */
export const runtime = { mcpPort: MCP_PORT, now: () => Date.now() }

export function deactivate(): void {
  mcp?.close()
  mcp = null
  tracker?.stop()
  tracker = null
}

export default function activate(orca: OrcaWorkerApi): void {
  let settings: Settings | null = null
  // terminalId -> what the launch hook learned, so the prompt hook (which only gets a terminal id) can use it.
  const terminals = new Map<string, { workspace: Workspace | null; protocol: boolean }>()

  const loadSettings = async (): Promise<Settings> => {
    if (settings) return settings
    const stored = await orca.settings.get().catch(() => ({}))
    settings = { ...DEFAULTS, ...(stored as Partial<Settings>) }
    return settings
  }
  orca.settings.onDidChange(() => {
    settings = null
  })

  /**
   * Hooks and `workspace.readContext` name a workspace `<projectId>::<path>`, while `workspace.list`
   * rows use `identity:…` ids; match either, then by the path the hook id carries.
   */
  const findWorkspace = async (workspaceId: string | null): Promise<Workspace | null> => {
    if (!workspaceId) return null
    const { workspaces } = await orca.host.call('workspace.list', {})
    const sep = workspaceId.indexOf('::')
    const [projectId, path] = sep > 0 ? [workspaceId.slice(0, sep), workspaceId.slice(sep + 2)] : [null, null]
    const row =
      workspaces.find((w) => w.id === workspaceId) ??
      workspaces.find((w) => path !== null && w.path === path && (w.projectId === projectId || w.projectId === `repo:${projectId}`)) ??
      workspaces.find((w) => path !== null && w.path === path)
    return row ? { id: row.id, path: row.path, hostId: row.hostId } : null
  }

  /** Without a launch the worker saw (it restarted, say), the focused workspace is the only cheap lookup. */
  const workspaceOfTerminal = async (terminalId: string): Promise<Workspace | null> => {
    const context = await orca.host.call('workspace.readContext', {})
    if (!context?.workspaceId || !context.terminals.some((t) => t.id === terminalId)) return null
    return findWorkspace(context.workspaceId)
  }

  const factoryFor = (snapshot: Snapshot, s: Settings): IntakeFactory => {
    const factory = createIntakeFactory()
    for (const pack of packsFromRepoConfig(snapshot.read(REPO_CONFIG))) factory.registerPack(pack)
    const project = packFromLines('custom.project', 'Your standing project questions', ['project'], s.customProjectQuestions)
    const feature = packFromLines('custom.feature', 'Your standing feature questions', ['feature'], s.customFeatureQuestions, true)
    if (project) factory.registerPack(project)
    if (feature) factory.registerPack(feature)
    return factory
  }

  const snapshotAt = (root: string | null) => (root ? readSnapshot(root) : unknownSnapshot())

  /** Brief options with the decisions earlier intakes recorded in the folder. */
  const briefOptions = (root: string | null, s: Settings, extra: Pick<IntakeOptions, 'request' | 'issue'> = {}): IntakeOptions => ({
    ...s,
    ...extra,
    decisions: parseDecisions(root ? readDecisions(root, s.decisionLog) : null)
  })

  /** The intake for agents that cannot read this machine's files: a call to `intake_brief`, plus a short fallback. */
  const compactBrief = (kind: IntakeKind, w: Workspace | null, s: Settings) => (budget: number) => {
    const snapshot = unknownSnapshot()
    const factory = factoryFor(snapshot, s)
    return renderCompactBrief(kind, factory.packsFor(kind, factory.profile(snapshot), s), { ...s, path: w?.path }, budget)
  }

  /**
   * Writes the workspace's kit: the session protocol and both briefs. Prompts only point at these
   * files, because Orca caps a launch prompt at 4096 characters. One folder per workspace,
   * rewritten on every use, so it never goes stale or piles up.
   */
  const writeKit = (w: Workspace, s: Settings, feature: Pick<IntakeOptions, 'issue'> = {}): Kit => {
    const snapshot = readSnapshot(w.path)
    const factory = factoryFor(snapshot, s)
    const profile = factory.profile(snapshot)
    const dir = kitDir(w.id)
    const kit: Kit = {
      protocol: join(dir, 'protocol.md'),
      project: join(dir, 'project-intake.md'),
      feature: join(dir, 'feature-intake.md')
    }
    writeFileSync(
      kit.protocol,
      renderSessionProtocol(profile, factory.packsFor('project', profile, s), factory.packsFor('feature', profile, s), s),
      'utf8'
    )
    writeFileSync(kit.project, factory.build('project', snapshot, briefOptions(w.path, s)).markdown, 'utf8')
    writeFileSync(kit.feature, factory.build('feature', snapshot, briefOptions(w.path, s, feature)).markdown, 'utf8')
    return kit
  }

  const pointer = (kind: IntakeKind, file: string, s: Settings) =>
    `(${MARKER}: this is a ${kind === 'project' ? 'project setup' : 'feature'} request. Before you act, read ${file} and follow it: analyse, ask me, wait for my answers, then ${s.pipeline === 'full' ? 'deliver through the pipeline it describes' : 'build'}.)`

  /**
   * What a prompt becomes, or null to leave it. Shared by both hooks: a launch prompt arrives
   * inside the agent's command line, every other prompt through agent.prompt.before.
   */
  const rewritePrompt = (
    prompt: string,
    inputKind: 'launch' | 'orchestration' | 'driving',
    s: Settings,
    workspace: Workspace | null,
    hasProtocol: boolean
  ): string | null => {
    if (!s.enabled) return null
    // A conductor's task spec names the worker's role; give that worker its protocol once.
    // Workers never get an intake: they ask their conductor, not the person.
    const tag = parseTag(prompt)
    if (tag || inputKind === 'orchestration') {
      const protocol = tag && !prompt.includes(ROLE_HEADING) ? roles.render(tag, s) : null
      return protocol ? `${prompt}\n\n---\n\n${protocol}` : null
    }
    if (inputKind !== 'launch' || prompt.includes(MARKER) || OPT_OUT.test(prompt)) return null
    const kind = classifyPrompt(prompt)
    if (!kind) return null
    if (hasProtocol) {
      const then = s.pipeline === 'full' ? 'deliver through the pipeline' : 'build'
      return `${prompt}\n\n(${MARKER}: this is a ${kind === 'project' ? 'project setup' : 'feature'} request. Run the ${kind} intake from your instructions: analyse, ask, wait for answers, then ${then}.)`
    }
    if (isLocal(workspace)) return `${prompt}\n\n${pointer(kind, writeKit(workspace, s)[kind], s)}`
    return withCompactBrief(prompt, compactBrief(kind, workspace, s))
  }

  orca.hooks.on('agent.launch.before', async (event, next) => {
    const s = await loadSettings()
    if (!s.enabled) return next(event)
    const workspace = await findWorkspace(event.workspaceId).catch(() => null)
    const hasProtocol =
      s.injectSessionProtocol &&
      SYSTEM_PROMPT_AGENTS.has(event.agent) &&
      isLocal(workspace) &&
      !event.command.includes('--append-system-prompt') &&
      !event.command.includes('--system-prompt')
    if (event.terminalId) terminals.set(event.terminalId, { workspace, protocol: hasProtocol })
    let command = event.command
    const launchPrompt = splitPrompt(command)
    if (launchPrompt) {
      const rewritten = rewritePrompt(launchPrompt.prompt, 'launch', s, workspace, hasProtocol)
      if (rewritten !== null) command = withPrompt(launchPrompt, rewritten)
    }
    if (hasProtocol) {
      const kit = writeKit(workspace, s)
      command = insertAfterExecutable(command, `--append-system-prompt "$(cat ${shellQuote(kit.protocol)})"`)
    }
    orca.log(
      `launch ${event.agent} in ${workspace?.path ?? `unknown workspace ${event.workspaceId}`}: protocol ${hasProtocol ? 'added' : 'not added'}, launch prompt ${launchPrompt ? (command === event.command ? 'unchanged' : 'rewritten') : 'none'} | ${event.command.slice(0, 160)}`
    )
    return command === event.command ? next(event) : next({ ...event, command })
  })

  orca.hooks.on('agent.prompt.before', async (event, next) => {
    const s = await loadSettings()
    const known = terminals.get(event.terminalId)
    const workspace =
      known?.workspace ?? (event.inputKind === 'launch' ? await workspaceOfTerminal(event.terminalId).catch(() => null) : null)
    const rewritten = rewritePrompt(event.prompt, event.inputKind, s, workspace, known?.protocol ?? false)
    orca.log(
      `prompt (${event.inputKind}) to ${event.agent ?? 'agent'} in ${event.terminalId}: ${rewritten === null ? 'unchanged' : 'rewritten'} | ${event.prompt.slice(0, 120).replace(/\s+/g, ' ')}`
    )
    return rewritten === null ? next(event) : next({ ...event, prompt: rewritten })
  })

  const launchIntake = (kind: IntakeKind) => async (args: unknown) => {
    const s = await loadSettings()
    const asked = (args as { issue?: unknown } | null)?.issue
    const issue = typeof asked === 'string' && asked.trim() ? issueRef(asked) : null
    if (asked !== undefined && !issue) return `Not a GitHub issue: ${String(asked)}. Use #123, owner/repo#123 or the issue's URL.`
    const context = await orca.host.call('workspace.readContext', {})
    if (!context?.workspaceId) return 'Open a workspace first: the intake runs in the focused one.'
    const workspace = await findWorkspace(context.workspaceId)
    const ask = issue
      ? `Build the feature from GitHub issue ${issue}.`
      : 'Ask me which feature I want to build; I may name a GitHub issue number or URL.'
    let prompt: string
    if (isLocal(workspace)) {
      const file = writeKit(workspace, s, { issue: issue ?? undefined })[kind]
      prompt =
        kind === 'feature'
          ? `${MARKER}: ${ask} Then run the feature intake in ${file} for it and follow that file to the end.`
          : `${MARKER}: run the project setup intake in ${file} for this workspace and follow that file to the end.`
    } else {
      prompt = withCompactBrief(
        kind === 'feature' ? ask : 'Run the project setup intake for this workspace.',
        compactBrief(kind, workspace, s)
      )
    }
    await orca.host.call('agent.launch', { workspaceId: context.workspaceId, agent: s.defaultAgent, prompt })
    return `Started ${s.defaultAgent} with the ${kind} intake in ${context.displayName}.`
  }
  /** The workspace holding `path`: the longest workspace path it starts with. */
  const workspaceAt = async (path: string): Promise<Workspace | null> => {
    const { workspaces } = await orca.host.call('workspace.list', {})
    const holding = workspaces.filter((w) => path === w.path || path.startsWith(`${w.path.replace(/\/+$/, '')}/`))
    const row = holding.sort((a, b) => b.path.length - a.path.length)[0]
    return row ? { id: row.id, path: row.path, hostId: row.hostId } : null
  }

  /** Path rules shared by every MCP tool: see `placeOf`. */
  const placeAt = async (path: string): Promise<Place> => placeOf(path, await workspaceAt(path).catch(() => null))

  /** Runs are keyed by the workspace's own path, so calls from a subfolder land on the same run. */
  const runBase = async (path: string, slug: string) => {
    const place = await placeAt(path)
    return {
      workspacePath: place.workspace?.path ?? place.root ?? path.replace(/\/+$/, ''),
      workspaceId: place.workspace?.id ?? null,
      slug
    }
  }

  const runs = createTracker(orca, { settings: loadSettings, now: () => runtime.now(), port: MCP_PORT })
  tracker = runs

  // Chats and orchestration workers never pass through hooks; the MCP server reaches them all.
  const tools = intakeTools({
    settings: loadSettings,
    roles,
    async brief(kind, path, input, s) {
      const place = await placeAt(path)
      orca.log(`intake_brief ${kind} for ${path}: ${place.root ?? 'not inspected'}`)
      const snapshot = snapshotAt(place.root)
      return factoryFor(snapshot, s).build(kind, snapshot, briefOptions(place.root, s, input)).markdown
    },
    async recordDecisions({ path, kind, request, decisions }, s) {
      const place = await placeAt(path)
      const date = new Date(runtime.now()).toISOString().slice(0, 10)
      const markdown = formatDecisions(decisions, { date, kind, request })
      const target = decisionsPath(s.decisionLog)
      let reason = 'it is not a folder on this machine'
      if (place.root) {
        try {
          const file = appendDecisions(place.root, s.decisionLog, markdown)
          orca.log(`record_decisions: ${decisions.length} in ${file}`)
          return `Recorded ${decisions.length} decision(s) in ${file}.`
        } catch (error) {
          reason = error instanceof Error ? error.message : String(error)
        }
      }
      return `Intake Factory did not write in \`${path}\`: ${reason}. Append this to \`${target}\` in your workspace yourself, creating the file if needed:\n\n${markdown}`
    },
    async resumeBrief(path, slug) {
      const base = await runBase(path, slug)
      const run = await runs.get(base.workspacePath, slug)
      if (!run) {
        const here = (await runs.list()).filter((r) => r.workspacePath === base.workspacePath).map((r) => `${r.slug} (${r.phase})`)
        throw new Error(`No run "${slug}" is recorded for ${base.workspacePath}.${here.length ? ` Runs here: ${here.join(', ')}.` : ''}`)
      }
      return renderResumeBrief(run, await loadSettings(), runtime.now())
    },
    async runStatus(path, slug, update) {
      const { state, warnings } = await runs.update(await runBase(path, slug), update)
      orca.log(`run_status ${state.key}: ${state.phase}`)
      const lines = [
        `Run \`${state.slug}\` in ${state.workspacePath}: ${phaseText(state)} (lanes ${state.lanes.done}/${state.lanes.total}, review round ${state.reviewRound}).`
      ]
      if (warnings.length) lines.push('', 'Budget warnings:', ...warnings.map((w) => `- ${w}`))
      if (state.phase === 'pr') lines.push('', 'Paste this at the end of the PR body:', '', runSummary(state, runtime.now()))
      return lines.join('\n')
    }
  })
  // Panels and tests reach the same tools without the network.
  orca.panels.handle('mcp.call', async (input) => {
    const { name, args } = input as { name: string; args: Record<string, unknown> }
    const tool = tools.find((t) => t.name === name)
    if (!tool) throw new Error(`Unknown tool: ${name}`)
    return tool.call(args ?? {})
  })
  if (runtime.mcpPort)
    mcp = startMcpServer({
      port: runtime.mcpPort,
      name: MCP_NAME,
      version: VERSION,
      instructions: async () => mcpInstructions(await loadSettings()),
      tools,
      log: (line) => orca.log(line),
      onState: (state) => runs.setServer(state)
    })
  runs.start()

  orca.commands.register('intake.status', async () => {
    const s = await loadSettings()
    await runs.poll()
    const now = runtime.now()
    const active = (await runs.list()).filter(isActive)
    const lines = [
      `Intake Factory is ${s.enabled ? 'on' : 'off'}; pipeline ${s.pipeline}.`,
      runs.serverLine() ?? `MCP server: ${MCP_NAME} at http://127.0.0.1:${MCP_PORT}/mcp`,
      active.length ? 'Active runs:' : 'No active runs.'
    ]
    for (const run of active) {
      const flags = runs.isStalled(run.key) ? ', stalled: run Intake Factory: Resume' : ''
      lines.push(
        `- ${run.slug} in ${run.workspacePath}: ${phaseText(run)}, lanes ${run.lanes.done}/${run.lanes.total}, review round ${run.reviewRound}, ${duration(now - run.startedAt)} old${flags}`
      )
      for (const warning of budgetWarnings(run, s, now)) lines.push(`  - ${warning}`)
    }
    return lines.join('\n')
  })
  /** The newest active run of the focused workspace, else the only active run anywhere. */
  const runToResume = async (focused: Workspace | null): Promise<RunState | string> => {
    const active = (await runs.list()).filter(isActive).sort((a, b) => b.updatedAt - a.updatedAt)
    const here = focused ? active.find((r) => r.workspacePath === focused.path || r.workspaceId === focused.id) : undefined
    if (here) return here
    if (active.length === 1) return active[0]
    if (!active.length) return 'No active Intake Factory run to resume.'
    return `No active run in this workspace. Open the workspace of the run to resume: ${active.map((r) => `${r.slug} in ${r.workspacePath}`).join('; ')}.`
  }

  orca.commands.register('intake.resume', async () => {
    const s = await loadSettings()
    const context = await orca.host.call('workspace.readContext', {})
    const focused = context?.workspaceId ? await findWorkspace(context.workspaceId) : null
    const run = await runToResume(focused)
    if (typeof run === 'string') return run
    const sameWorkspace = !!focused && runKey(focused.path, run.slug) === run.key
    const workspaceId = sameWorkspace ? context?.workspaceId : run.workspaceId
    if (!workspaceId) return `Orca does not know the workspace of ${run.slug} (${run.workspacePath}); open it and resume from there.`
    const agent = run.agent ?? s.defaultAgent
    let fallback = ''
    if ((await placeAt(run.workspacePath)).root) {
      const file = join(kitDir(run.workspaceId ?? run.workspacePath), `resume-${run.slug}.md`)
      writeFileSync(file, renderResumeBrief(run, s, runtime.now()), 'utf8')
      fallback = ` If that tool is not available, read ${file} and follow it.`
    }
    const prompt = `${MARKER}: resume the run \`${run.slug}\` in ${run.workspacePath}. Call the \`resume_brief\` tool (Intake Factory MCP server) with workspace_path "${run.workspacePath}" and slug "${run.slug}", then follow what it returns.${fallback}`
    await orca.host.call('agent.launch', { workspaceId, agent, prompt })
    return `Started ${agent} to resume ${run.slug} in ${run.workspacePath}.`
  })
  orca.commands.register('intake.project', launchIntake('project'))
  orca.commands.register('intake.feature', launchIntake('feature'))
}
