# Changelog

All notable changes to this project are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Added

- CI on GitHub Actions (Node 22): lint, typecheck and the factory tests on every push and pull request.
- Dev tooling as npm scripts: `lint`, `format`, `typecheck`, `test`, `test:ci`, `validate` and `types`.
- Biome for linting and formatting (2 spaces, single quotes, no semicolons), enforced in CI.
- Committed Orca typings in `.orca/types`, refreshed with `npm run types`.
- A CI-only loader that runs the factory tests under `node:test` without Orca.
- Detection of Orca plugin repositories (`orca-plugin.json` yields the `orca-plugin` signal).
- Detection of TypeScript-only repositories (`tsconfig.json` without `package.json` yields `typescript`).
- `AGENTS.md` with commands, layout, style and release steps for coding agents; `CLAUDE.md` points to it.
- A release workflow: pushing a `v*` tag runs the checks, verifies the tag matches the `orca-plugin.json` version and creates a GitHub release from this changelog.

## [0.1.0]

Initial release.

### Added

- **The intake:** agents analyse the workspace first, ask questions tailored to the code, wait for the answers and confirm a plan before writing anything. A repository that holds only scaffolding gets the project setup intake.
- **The factory** (`src/factory/`): detectors turn top-level files into signals, question packs switch on and off by signal, and phases and roles are data that can be added or replaced by id. Custom questions come from settings or a per-repository `.intake-factory.json`.
- **The MCP server** `intake-factory` on `127.0.0.1:47713`, which reaches every agent Orca launches and serves `intake_brief` and `role_protocol`.
- **The hooks** `agent.launch.before` and `agent.prompt.before`, which add the protocol and the intake to terminal agent sessions and prompts.
- **The delivery pipeline:** plan, parallel lanes in their own worktrees coordinated through a shared board and Orca mail, merge, review, feedback rounds and a draft PR, with approval gates for the plan and the PR.

[Unreleased]: https://github.com/fvambi/orca-intake-factory/compare/v0.1.0...HEAD
[0.1.0]: https://github.com/fvambi/orca-intake-factory/releases/tag/v0.1.0
