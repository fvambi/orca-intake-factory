// What the plugin's MCP server tells every agent Orca launches, and the tools it offers them.
import type { McpTool } from './mcp.ts'
import type { RoleRegistry } from './factory/roles.ts'
import type { IntakeKind } from './factory/types.ts'
import type { Settings } from './settings.ts'

export const MCP_PORT = 47713
export const MCP_NAME = 'intake-factory'

export function mcpInstructions(s: Settings): string {
  if (!s.enabled) return 'Intake Factory is switched off. Ignore this server.'
  const features =
    s.featureMode === 'always'
      ? 'every request to build a new feature or capability'
      : 'every request to build a new feature or capability that spans more than one file or leaves real design choices open'
  const deliver = s.pipeline === 'full' ? 'deliver it through the orchestrated pipeline the brief describes' : 'build it'
  return `Intake Factory (an Orca plugin) makes agents analyse first, then ask, then deliver.

If you talk to the person (your prompt is not an Orca orchestration dispatch): for a request to set up, bootstrap or restructure a project, and for ${features}, do not write code yet. Call the \`intake_brief\` tool with kind "project" or "feature", the absolute path of your workspace and the request, then follow the brief it returns: analyse the code, ask the person your questions, wait for the answers, confirm a plan, then ${deliver}. In a repository that holds only scaffolding (git, README, licence), run the project intake before anything else.

If you are a worker (your prompt is an Orca orchestration dispatch, or its task starts with an \`[intake-factory role=…]\` tag): never run an intake and never ask the person; ask your coordinator with \`orca orchestration ask\`. If your task has the tag but not the heading "Intake Factory role protocol", call \`role_protocol\` with the tag's values first and follow what it returns.

Skip the intake when the person says so ("skip the questions", [no-intake]), and for typo fixes, one-line changes and questions.`
}

export type IntakeToolDeps = {
  settings(): Promise<Settings>
  /** The brief for the workspace that holds `path`, or an error when Orca knows no such workspace. */
  brief(kind: IntakeKind, path: string, request: string | undefined, s: Settings): Promise<string>
  roles: RoleRegistry
}

const text = (value: unknown, field: string): string => {
  if (typeof value !== 'string' || !value.trim()) throw new Error(`${field} is required`)
  return value.trim()
}

export function intakeTools(deps: IntakeToolDeps): McpTool[] {
  return [
    {
      name: 'intake_brief',
      description:
        'Returns the Intake Factory brief for a workspace: what Orca detected in it, the questions to settle with the person, the rules for asking, and the delivery pipeline (plan, lanes, review, feedback, PR) to run after the go-ahead.',
      inputSchema: {
        type: 'object',
        properties: {
          kind: {
            type: 'string',
            enum: ['project', 'feature'],
            description: 'project: setting up or restructuring a project. feature: building something new in it.'
          },
          workspace_path: { type: 'string', description: 'Absolute path of your workspace (your working directory).' },
          request: { type: 'string', description: "The person's request, in their words." }
        },
        required: ['kind', 'workspace_path']
      },
      async call(args) {
        const kind = args.kind === 'project' ? 'project' : args.kind === 'feature' ? 'feature' : null
        if (!kind) throw new Error('kind must be "project" or "feature"')
        const request = typeof args.request === 'string' ? args.request : undefined
        return deps.brief(kind, text(args.workspace_path, 'workspace_path'), request, await deps.settings())
      }
    },
    {
      name: 'role_protocol',
      description:
        'Returns the rules for a worker role in an Intake Factory run: scope, progress notes, how to talk to the other agents, and how to hand in. Conductors append it to each task spec; workers call it when their spec lacks it.',
      inputSchema: {
        type: 'object',
        properties: {
          role: { type: 'string', description: 'The role from the tag, such as lane or reviewer.' },
          run: { type: 'string', description: 'The Orca orchestration run id.' },
          board: { type: 'string', description: "Absolute path of the run's board.md." },
          lane: { type: 'string', description: 'The lane id, for lane workers.' }
        },
        required: ['role', 'run', 'board']
      },
      async call(args) {
        const tag = {
          role: text(args.role, 'role'),
          run: text(args.run, 'run'),
          board: text(args.board, 'board'),
          lane: typeof args.lane === 'string' ? args.lane : undefined
        }
        const rendered = deps.roles.render(tag, await deps.settings())
        if (!rendered) throw new Error(`Unknown role "${tag.role}". Known roles: ${deps.roles.ids().join(', ')}`)
        return rendered
      }
    }
  ]
}
