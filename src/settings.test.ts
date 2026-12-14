// The manifest and the code agree on settings and version.
import { assert, test } from 'orca/testing'
import { readFileSync } from 'node:fs'
import { DEFAULTS, VERSION } from './settings'

const manifest = JSON.parse(readFileSync(decodeURIComponent(new URL('../orca-plugin.json', import.meta.url).pathname), 'utf8')) as {
  version: string
  contributes: { settings: { key: string; default: unknown }[] }
}

test('every manifest setting has the same default in code, and the reverse', () => {
  const declared = Object.fromEntries(manifest.contributes.settings.map((s) => [s.key, s.default]))
  assert.deepEqual(Object.keys(declared).sort(), Object.keys(DEFAULTS).sort())
  assert.deepEqual(declared, { ...DEFAULTS })
})

test('the manifest version is the one the MCP server reports', () => {
  assert.equal(manifest.version, VERSION)
  assert.equal(VERSION, '0.2.0')
})
