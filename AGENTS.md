# AGENTS.md

Intake Factory is an [Orca](https://github.com/stablyai/orca) plugin (`execution: trusted-worker`, see `orca-plugin.json`). Its entry is `src/worker.ts`, which registers the hooks and commands and serves the `intake-factory` MCP server on `127.0.0.1:47713`.

## Layout

- `src/`: the worker (`worker.ts`), hooks, commands (`command.ts`), prompt classification (`classify.ts`), workspace snapshots (`snapshot.ts`), settings and the MCP server (`mcp.ts`, `agent-mcp.ts`).
- `src/factory/`: the intake factory, made of detectors, question packs, the delivery pipeline, roles and the brief renderer.
- `scripts/ci/`: the CI-only shim that maps `orca/testing` to `node:test` and `node:assert`, so plain Node can run pure tests. The plugin never loads it.
- `.orca/types/`: the committed Orca typings. Refresh them with `npm run types` after an Orca upgrade; it stages the refreshed `.orca/types` (`git add -f`, because Orca writes a nested `.orca/.gitignore` that would hide new files), so commit the result.

## Commands

| Command | What it does |
| --- | --- |
| `npm run lint` | `biome check .` (lint and format check, enforced in CI) |
| `npm run format` | `biome check --write .` |
| `npm run typecheck` | `tsc -p .` (Orca transpiles without checking) |
| `npm test` | `orca plugin test .`, every test, local only |
| `npm run test:ci` | The pure tests (`src/factory/*.test.ts` and the `src/*.test.ts` files that skip the harness) on plain Node through the shim |
| `npm run validate` | `orca plugin validate .` |
| `npm run types` | `orca plugin types .`, then stages the refreshed `.orca/types` |

CI (`.github/workflows/ci.yml`, Node 22) runs `npm ci`, `lint`, `typecheck` and `test:ci` on every push and pull request.

## Style

- Biome (`biome.json`): 2 spaces, single quotes, no semicolons, line width 140, no trailing commas. Run `npm run format` before you commit.
- Zero runtime dependencies. `package.json` holds dev tools only.
- Orca ships no `@types/node`, so every Node built-in the code uses is declared in `src/node-shim.d.ts`. Add a declaration there when you use a new one.

## Tests

- Pure tests run in CI: any `src/factory/*.test.ts`, and any `src/*.test.ts` that imports only `test` and `assert` from `'orca/testing'` (not `mockHost`, `mountWorker` or `./test-kit`).
- Tests that need Orca's harness (`mockHost`, `mountWorker`, `./test-kit`), like `src/worker.test.ts`, run only locally through `npm test` (`orca plugin test .`). Run it before you push.

## Releasing

1. Move the "Unreleased" section of `CHANGELOG.md` under the new version.
2. Bump `version` in `orca-plugin.json`.
3. Run `npm run validate` and `orca plugin release-entry .` locally.
4. Tag `v<version>` and push the tag. `.github/workflows/release.yml` runs the CI checks, fails if the tag doesn't match the manifest version, and creates the GitHub release from that version's changelog section.
