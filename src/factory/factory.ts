// The intake factory: register detectors and question packs, then build a brief for a folder.
import { builtinDetectors } from './detectors.ts'
import { builtinPacks } from './packs.ts'
import { renderBrief } from './brief.ts'
import { questionKey } from './decisions.ts'
import { starterPack } from './starters.ts'
import type { Detector, IntakeBrief, IntakeKind, IntakeOptions, Profile, Question, QuestionPack, Snapshot } from './types.ts'

/** How many settled decisions a brief lists, newest kept. */
const MAX_SETTLED = 30

/** Entries that do not make a folder a project: an empty repo can hold these. */
const SCAFFOLDING =
  /^(\.git\/?|\.gitignore|\.gitattributes|\.ds_store|\.orca\/|\.idea\/|\.vscode\/|readme(\..*)?|license(\..*)?|licence(\..*)?)$/i

export type IntakeFactory = {
  registerDetector(detector: Detector): IntakeFactory
  registerPack(pack: QuestionPack): IntakeFactory
  profile(snapshot: Snapshot): Profile
  /** With `starterKit` on, project intakes also get the starter kit pack for the detected stack. */
  packsFor(kind: IntakeKind, profile: Profile, options?: { starterKit?: boolean }): QuestionPack[]
  build(kind: IntakeKind, snapshot: Snapshot, options: IntakeOptions): IntakeBrief
}

export function createIntakeFactory(seed: { detectors?: Detector[]; packs?: QuestionPack[] } = {}): IntakeFactory {
  const detectors = new Map<string, Detector>()
  const packs = new Map<string, QuestionPack>()
  for (const d of seed.detectors ?? builtinDetectors) detectors.set(d.id, d)
  for (const p of seed.packs ?? builtinPacks) packs.set(p.id, p)

  const factory: IntakeFactory = {
    // Registering an id again replaces it, so a repo or setting can override a built-in.
    registerDetector(detector) {
      detectors.set(detector.id, detector)
      return factory
    },
    registerPack(pack) {
      packs.set(pack.id, pack)
      return factory
    },
    profile(snapshot) {
      const seen = new Map<string, Profile['signals'][number]>()
      for (const detector of detectors.values()) {
        try {
          for (const signal of detector.detect(snapshot)) if (!seen.has(signal.id)) seen.set(signal.id, signal)
        } catch {
          // One broken detector must not stop the intake.
        }
      }
      const meaningful = [...snapshot.entries].filter((e) => !SCAFFOLDING.test(e))
      return { root: snapshot.root, isEmpty: meaningful.length === 0, signals: [...seen.values()] }
    },
    packsFor(kind, profile, options) {
      const ids = new Set(profile.signals.map((s) => s.id))
      const starter = kind === 'project' && options?.starterKit ? [starterPack([...ids])] : []
      return [...packs.values(), ...starter]
        .filter((p) => p.kinds.includes(kind))
        .filter((p) => !p.when?.length || p.when.some((id) => ids.has(id)))
        .filter((p) => !p.unless?.some((id) => ids.has(id)))
        .sort((a, b) => (a.order ?? 50) - (b.order ?? 50))
    },
    build(kind, snapshot, options) {
      const profile = factory.profile(snapshot)
      const log = options.decisions ?? new Map()
      // A per-request question (this feature's scope, say) is asked every time, whatever was recorded.
      const perRequest = new Set([...packs.values()].flatMap((p) => p.questions.filter((q) => q.perRequest).map((q) => questionKey(p, q))))
      const open = factory
        .packsFor(kind, profile, options)
        .map((p) => ({ ...p, questions: p.questions.filter((q) => q.perRequest || !log.has(questionKey(p, q))) }))
        .filter((p) => p.questions.length)
      const settled = [...log.values()].filter((d) => !perRequest.has(d.id)).slice(-MAX_SETTLED)
      return { kind, profile, packs: open, settled, markdown: renderBrief(kind, profile, open, options, settled) }
    }
  }
  return factory
}

/** One question per non-empty line, as typed in Settings. */
export function packFromLines(id: string, title: string, kinds: IntakeKind[], text: string, perRequest = false): QuestionPack | null {
  const questions: Question[] = text
    .split('\n')
    .map((line) => line.replace(/^\s*[-*\d.)]+\s*/, '').trim())
    .filter(Boolean)
    .map((line, i) => ({ id: `${id}.${i + 1}`, text: line, perRequest }))
  return questions.length ? { id, title, kinds, order: 90, questions } : null
}

/**
 * Packs a repository ships in `.intake-factory.json`:
 * `{ "packs": [{ "id", "title", "kinds": ["project"|"feature"], "when"?, "questions": [string | {id,text,why?,options?}] }] }`.
 * Anything malformed is skipped.
 */
export function packsFromRepoConfig(text: string | null): QuestionPack[] {
  if (!text) return []
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch {
    return []
  }
  const list = (raw as { packs?: unknown })?.packs
  if (!Array.isArray(list)) return []
  const out: QuestionPack[] = []
  for (const item of list) {
    if (!item || typeof item !== 'object') continue
    const p = item as Record<string, unknown>
    if (typeof p.id !== 'string' || !Array.isArray(p.questions)) continue
    const kinds = (Array.isArray(p.kinds) ? p.kinds : ['project', 'feature']).filter(
      (k): k is IntakeKind => k === 'project' || k === 'feature'
    )
    const questions = p.questions.flatMap((q, i): Question[] => {
      if (typeof q === 'string') return q.trim() ? [{ id: `${p.id}.${i + 1}`, text: q.trim() }] : []
      if (q && typeof q === 'object' && typeof (q as Question).text === 'string') {
        const { id, text, why, options, perRequest } = q as Question
        return [
          {
            id: typeof id === 'string' ? id : `${p.id}.${i + 1}`,
            text,
            why,
            options: Array.isArray(options) ? options.map(String) : undefined,
            perRequest: perRequest === true || undefined
          }
        ]
      }
      return []
    })
    if (!kinds.length || !questions.length) continue
    out.push({
      id: p.id,
      title: typeof p.title === 'string' ? p.title : p.id,
      kinds,
      when: Array.isArray(p.when) ? p.when.map(String) : undefined,
      order: typeof p.order === 'number' ? p.order : 80,
      questions
    })
  }
  return out
}
