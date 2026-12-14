// The factory's vocabulary: a snapshot of a folder goes through detectors into a profile,
// and the profile plus an intake kind picks question packs.

export type IntakeKind = 'project' | 'feature'

/** What a detector may look at: the folder's top-level entries and a few small files. */
export type Snapshot = {
  root: string
  /** Top-level entry names; folders end with `/`. */
  entries: ReadonlySet<string>
  /** Reads a small text file relative to `root`; null when missing or too large. */
  read(relativePath: string): string | null
}

export type Signal = {
  /** Stable id packs refer to, such as `node`, `laravel`, `docker`. */
  id: string
  /** Short human label, such as `Laravel 11 (PHP)`. */
  label: string
  category: 'language' | 'framework' | 'tooling' | 'infra' | 'testing' | 'layout'
}

export type Detector = {
  id: string
  detect(snapshot: Snapshot): Signal[]
}

export type Profile = {
  root: string
  /** True when the folder holds nothing but scaffolding such as `.git`, a README or a license. */
  isEmpty: boolean
  signals: Signal[]
}

export type Question = {
  /** Unique within its pack; an id with a dot (`starter.ci`) is already global, see `questionKey`. */
  id: string
  text: string
  /** Why the answer matters; shown to the agent so it can explain the question. */
  why?: string
  /** Choices the agent may offer; it should still accept a free answer. */
  options?: string[]
  /** Belongs to one request (its scope, its users): a recorded answer never settles it for later intakes. */
  perRequest?: boolean
}

export type QuestionPack = {
  id: string
  title: string
  kinds: readonly IntakeKind[]
  /** Signal ids this pack needs, any of them. Empty means it always applies. */
  when?: readonly string[]
  /** Signal ids that suppress this pack. */
  unless?: readonly string[]
  /** Lower runs first. Base packs use 0, stack packs 50, custom packs 90. */
  order?: number
  questions: Question[]
}

export type PipelineOptions = {
  /** `full` delivers every approved intake through plan, lanes, review, feedback and PR. */
  pipeline: 'full' | 'off'
  /** The most lanes one plan may have. */
  maxLanes: number
  maxParallelLanes: number
  /** Agent ids for workers; empty means the conductor's own agent. */
  laneAgent: string
  reviewerAgent: string
  maxReviewRounds: number
  /** One reviewer focus per line; empty means one general reviewer. */
  reviewFocus: string
  /** 0 means no limit. */
  maxRunMinutes: number
  /** Project plans set up CI, lint, tests and agent docs in the foundation lane. */
  starterKit: boolean
  planApproval: boolean
  prApproval: boolean
  prDraft: boolean
  /** A GitHub issue the work comes from: `#12`, `owner/repo#12` or its URL. */
  issue?: string
}

export type IntakeOptions = PipelineOptions & {
  maxQuestions: number
  featureMode: 'always' | 'non-trivial'
  decisionLog: string
  /** The person's request, when known, so the brief can quote it. */
  request?: string
  /** Decisions recorded by earlier intakes; their questions are not asked again. */
  decisions?: DecisionLog
}

export type DecisionEntry = { id: string; question: string; answer: string; date: string; source: string }
export type DecisionLog = ReadonlyMap<string, DecisionEntry>

/** Who a worker is, as the conductor writes it at the top of a task spec. */
export type RoleTag = {
  role: string
  run: string
  board: string
  lane?: string
  /** A reviewer's focus, such as `security`. */
  focus?: string
}

/** A worker role the conductor can dispatch. The prompt hook appends its protocol to the spec. */
export type Role = {
  id: string
  title: string
  render(tag: RoleTag, options: PipelineOptions): string
}

/** One step of the delivery pipeline, as the conductor runs it. */
export type Phase = {
  id: string
  title: string
  render(kind: IntakeKind, options: PipelineOptions): string
}

export type IntakeBrief = {
  kind: IntakeKind
  profile: Profile
  /** The questions still open: settled ones are dropped. */
  packs: QuestionPack[]
  /** Recorded decisions the brief lists as settled. */
  settled: DecisionEntry[]
  markdown: string
}
