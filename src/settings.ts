// The plugin's settings as code reads them; the manifest's contributes.settings declares the same keys.
import { DEFAULT_PIPELINE } from './factory/pipeline.ts'
import type { IntakeOptions } from './factory/types.ts'

export const VERSION = '0.2.0'

export type Settings = Omit<IntakeOptions, 'request' | 'issue' | 'decisions'> & {
  enabled: boolean
  injectSessionProtocol: boolean
  defaultAgent: string
  customProjectQuestions: string
  customFeatureQuestions: string
  stallMinutes: number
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
  stallMinutes: 20,
  ...DEFAULT_PIPELINE
}
