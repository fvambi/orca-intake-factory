# Changelog

All notable changes to this project are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [0.2.0]

### Added

- **Decision memory:** after the go-ahead, agents record each settled question with the `record_decisions` tool. Later intakes list those answers under "Already settled" and skip the questions. Questions that belong to one request (scope, users, acceptance criteria) are still asked every time. Decisions live in the repository's git directory, shared by all its worktrees and never committed, or in the decision log folder when one is set.
- **Run tracking:** the conductor reports every phase, lane merge and gate with the `run_status` tool. The status bar shows the run (`Intake · csv-export: Lanes 1/2`, `Review 2`, `waiting for you`), and **Intake Factory: Show status** lists every active run.
- **Resume:** a run whose workspace has no agent left, or that went quiet, shows as stalled with a notification. **Intake Factory: Resume the last run here** starts a new conductor, which rebuilds the picture with the `resume_brief` tool and continues from the recorded phase.
- **Several reviewers:** the **Review focus** setting starts one reviewer per line (such as correctness, security, tests) in parallel. The conductor merges and verifies their findings. **Agent for reviews** takes a comma list, used round-robin.
- **Starter kit:** project intakes recommend CI, lint, format and test tooling for the detected stack, and the `foundation` lane sets up what you choose.
- **GitHub issues:** a request that names an issue (`#12`, `owner/repo#12` or its URL) reads the issue with `gh` first, asks only what it leaves open, and the PR closes it. `intake.feature` accepts an `issue` argument.
- **Budgets:** **Lanes per plan** and **Time budget per run** settings. `run_status` returns a warning when a run exceeds them or the review round limit, and the person is notified.
- **Remote workspaces:** SSH, runtime and WSL workspaces get a compact intake prompt that fits Orca's 4096-character launch limit and points at `intake_brief`. The interview commands now work there too.
- A demo animation in the README.
- CI on GitHub Actions (Node 22): lint, typecheck and the factory tests on every push and pull request.
- Dev tooling as npm scripts: `lint`, `format`, `typecheck`, `test`, `test:ci`, `validate` and `types`.
- Biome for linting and formatting (2 spaces, single quotes, no semicolons), enforced in CI.
- Committed Orca typings in `.orca/types`, refreshed with `npm run types`.
- A CI-only loader that runs the factory tests under `node:test` without Orca.
- Detection of Orca plugin repositories (`orca-plugin.json` yields the `orca-plugin` signal).
- Detection of TypeScript-only repositories (`tsconfig.json` without `package.json` yields `typescript`).
- `AGENTS.md` with commands, layout, style and release steps for coding agents; `CLAUDE.md` points to it.
- A release workflow: pushing a `v*` tag runs the checks, verifies the tag matches the `orca-plugin.json` version and creates a GitHub release from this changelog.

### Changed

- The MCP server answers `GET /health`. It refuses requests with an `Origin` header, a foreign `Host` or a non-JSON body, so web pages cannot reach it. When another Intake Factory holds the port it shares that server and takes over when it exits. When another program holds it, the status bar and a notification say so.
- `intake_brief` and the other tools also read a local git folder this Orca does not know, so agents of a second Orca instance get a real brief.
- New permissions: `storage:own` (run state), `notifications:show` (stalls, budgets, port) and `agent:read` (stall detection).

### Fixed

- Prompts from the interview commands no longer get a second intake pointer from the launch hook.

## [0.1.0]

Initial release.

### Added

- **The intake:** agents analyse the workspace first, ask questions tailored to the code, wait for the answers and confirm a plan before writing anything. A repository that holds only scaffolding gets the project setup intake.
- **The factory** (`src/factory/`): detectors turn top-level files into signals, question packs switch on and off by signal, and phases and roles are data that can be added or replaced by id. Custom questions come from settings or a per-repository `.intake-factory.json`.
- **The MCP server** `intake-factory` on `127.0.0.1:47713`, which reaches every agent Orca launches and serves `intake_brief` and `role_protocol`.
- **The hooks** `agent.launch.before` and `agent.prompt.before`, which add the protocol and the intake to terminal agent sessions and prompts.
- **The delivery pipeline:** plan, parallel lanes in their own worktrees coordinated through a shared board and Orca mail, merge, review, feedback rounds and a draft PR, with approval gates for the plan and the PR.

[Unreleased]: https://github.com/fvambi/orca-intake-factory/compare/v0.2.0...HEAD
[0.2.0]: https://github.com/fvambi/orca-intake-factory/compare/v0.1.0...v0.2.0
[0.1.0]: https://github.com/fvambi/orca-intake-factory/releases/tag/v0.1.0
