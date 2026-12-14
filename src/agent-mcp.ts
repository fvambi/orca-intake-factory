// What the plugin's MCP server tells every agent Orca launches, and the tools it offers them.
import type { McpTool } from './mcp.ts'
import type { RoleRegistry } from './factory/roles.ts'
import type { IntakeKind } from './factory/types.ts'
import { parseDecisionList, type Decision } from './factory/decisions.ts'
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
  /** Appends to the workspace's decisions file; returns where, or the Markdown to append when it cannot write. */
  recordDecisions(input: { path: string; kind: IntakeKind; request?: string; decisions: Decision[] }, s: Settings): Promise<string>
  roles: RoleRegistry
}

const text = (value: unknown, field: string): string => {
  if (typeof value !== 'string' || !value.trim()) throw new Error(`${field} is required`)
  return value.trim()
}

const optional = (value: unknown): string | undefined => (typeof value === 'string' && value.trim() ? value.trim() : undefined)

const intakeKind = (value: unknown): IntakeKind => {
  if (value === 'project' || value === 'feature') return value
  throw new Error('kind must be "project" or "feature"')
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
          kind: { type: 'string', enum: ['project', 'feature'], description: 'project: setting up or restructuring a project. feature: building something new in it.' },
          workspace_path: { type: 'string', description: 'Absolute path of your workspace (your working directory).' },
          request: { type: 'string', description: "The person's request, in their words." }
        },
        required: ['kind', 'workspace_path']
      },
      async call(args) {
        return deps.brief(intakeKind(args.kind), text(args.workspace_path, 'workspace_path'), optional(args.request), await deps.settings())
      }
    },
    {
      name: 'record_decisions',
      description:
        "Records the decisions of an intake after the person's go-ahead, so later intakes in this workspace don't ask them again. Returns the file it wrote, or the Markdown for you to append when the plugin cannot write there.",
      inputSchema: {
        type: 'object',
        properties: {
          workspace_path: { type: 'string', description: 'Absolute path of your workspace.' },
          kind: { type: 'string', enum: ['project', 'feature'] },
          request: { type: 'string', description: "The person's request, in their words." },
          decisions: {
            type: 'array',
            description: 'Every question you settled: the id shown next to it in the brief, or adhoc.<slug> for one you added.',
            items: {
              type: 'object',
              properties: { id: { type: 'string' }, question: { type: 'string' }, answer: { type: 'string' } },
              required: ['id', 'question', 'answer']
            }
          }
        },
        required: ['workspace_path', 'kind', 'decisions']
      },
      async call(args) {
        const input = {
          path: text(args.workspace_path, 'workspace_path'),
          kind: intakeKind(args.kind),
          request: optional(args.request),
          decisions: parseDecisionList(args.decisions)
        }
        return deps.recordDecisions(input, await deps.settings())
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
        const tag = { role: text(args.role, 'role'), run: text(args.run, 'run'), board: text(args.board, 'board'), lane: typeof args.lane === 'string' ? args.lane : undefined }
        const rendered = deps.roles.render(tag, await deps.settings())
        if (!rendered) throw new Error(`Unknown role "${tag.role}". Known roles: ${deps.roles.ids().join(', ')}`)
        return rendered
      }
    }
  ]
}
