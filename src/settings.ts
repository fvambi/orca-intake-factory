// The plugin's settings as code reads them; the manifest's contributes.settings declares the same keys.
import { DEFAULT_PIPELINE } from './factory/pipeline.ts'
import type { IntakeOptions } from './factory/types.ts'

export type Settings = IntakeOptions & {
  enabled: boolean
  injectSessionProtocol: boolean
  defaultAgent: string
  customProjectQuestions: string
  customFeatureQuestions: string
}

export const DEFAULTS: Settings = {
  enabled: true,
  injectSessionProtocol: true,
  featureMode: 'non-trivial',
  maxQuestions: 8,
  decisionLog: '',
  defaultAgent: 'claude',
  customProjectQuestions: '',
  customFeatureQuestions: '',
  ...DEFAULT_PIPELINE
}
