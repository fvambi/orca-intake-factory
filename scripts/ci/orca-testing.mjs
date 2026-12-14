// CI stand-in for Orca's `orca/testing` kit: the node:test and node:assert/strict parts only.
// The host mocks need Orca itself, so tests that use them run locally with `orca plugin test .`.
export { afterEach, beforeEach, describe, test } from 'node:test'
export { default as assert } from 'node:assert/strict'

const localOnly = (name) => () => {
  throw new Error(`orca/testing ${name}() is local-only, run orca plugin test .`)
}

export const mockHost = localOnly('mockHost')
export const mockEditorHost = localOnly('mockEditorHost')
export const mount = localOnly('mount')
export const mountWorker = localOnly('mountWorker')
export const hostError = localOnly('hostError')
export const stored = localOnly('stored')
export const defineCheck = localOnly('defineCheck')
