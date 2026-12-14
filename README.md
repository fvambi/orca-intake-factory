# Intake Factory

An [Orca](https://github.com/stablyai/orca) plugin that makes agents **analyse first, then ask, then deliver**.

When you ask an agent to set up a project or build a feature, it first reads the code. Then it asks you questions tailored to that code, waits for your answers, and confirms a plan. After that it delivers the work through Orca's orchestration:

```
intake ─► plan ─(you approve)─► lane ∥ lane ∥ lane ─► merge ─► review ─► feedback ─(you approve)─► draft PR
            board.md ◄──── progress notes, contracts, questions ────► conductor ◄──► you
```

The agent you talk to becomes the **conductor**. Lane workers write the code in their own worktrees and coordinate through a shared board and Orca mail. A reviewer, by default a different agent than the lanes, checks the result before anything becomes a pull request.

## Install

```sh
orca plugin install https://github.com/fvambi/orca-intake-factory --approve <fingerprint>
```

Orca prints the fingerprint and the access the plugin asks for:
- run its own code in a worker;
- read your workspaces;
- launch agents;
- its own settings.

## How it reaches every agent

| Layer | Reaches | What it does |
| --- | --- | --- |
| **MCP server** `intake-factory` (served by the plugin worker on `127.0.0.1:47713`) | Every agent Orca launches: chats, terminal CLIs and orchestration workers | Its instructions carry the protocol into each agent's system prompt. Its tools return the tailored brief (`intake_brief`) and the worker role rules (`role_protocol`). |
| `agent.launch.before` hook | Terminal Claude Code launches | Adds the full session protocol with `--append-system-prompt`. Rewrites the launch prompt that Orca passes after `--` into an intake request. |
| `agent.prompt.before` hook | Prompts Orca types into terminal agents | Adds the intake to feature and setup prompts, and the role protocol to tagged worker tasks. |

Orca's chats and orchestration workers are "structured" sessions that plugin hooks don't see, which is why the MCP server is the main mechanism. A status bar item (**Intake**) keeps the worker, and with it the MCP server, running while the plugin is enabled.

## The intake

`intake_brief` builds each brief from a factory (`src/factory/`):

```
workspace ──► Snapshot ──► Detectors ──► Profile (signals) ──► Question packs ──► Brief (+ pipeline)
```

- **Detectors** (`detectors.ts`) turn top-level files into signals: Node, TypeScript, React, Next.js, Laravel, Pest, Python, Django, Go, Rust, Docker, monorepo and more. An `orca-plugin.json` marks an Orca plugin, and a `tsconfig.json` counts as TypeScript even without a `package.json`.
- **Question packs** (`packs.ts`) declare the intake kinds they serve (`project`, `feature`) and the signals that switch them on (`when`) or off (`unless`). A Laravel repository, for example, gets "Blade, Livewire or Inertia?".
- **Phases** (`pipeline.ts`) and **roles** (`roles.ts`) are data too. `createIntakeFactory().registerDetector(...).registerPack(...)` and `createRoleRegistry().register(...)` add or replace them by id.

The agent tailors the questions to the code it read, asks at most *N* per round, and waits for your answers before it writes anything. A repository that holds only scaffolding (git, README, licence) gets the project setup intake before anything else.

To skip the intake, say "skip the questions" or add `[no-intake]`. Typo fixes, one-line changes and questions never trigger it.

### Your own questions

- **Settings:** *Your project setup questions* and *Your feature questions*, one per line.
- **Per repository:** a `.intake-factory.json` at the root:

  ```json
  {
    "packs": [
      {
        "id": "acme.feature",
        "title": "Acme rules",
        "kinds": ["feature"],
        "when": ["laravel"],
        "questions": ["Which Jira epic is this under?", { "id": "flag", "text": "Behind a Pennant flag?", "options": ["Yes", "No"] }]
      }
    ]
  }
  ```

## The delivery pipeline

1. **Plan.** The conductor:
   - creates an Orca Run and writes `.intake-factory/<slug>/plan.md`: the decisions, the architecture, the shared **contracts**, and a lanes table with owned paths, dependencies and acceptance criteria. Lanes are split by file ownership, so no two lanes edit the same file, and a new project starts with a `foundation` lane;
   - writes `board.md`, the shared roster of lanes, dispatch ids, branches, status, contracts and decisions;
   - adds `.intake-factory/` to `.git/info/exclude`.

   **Gate:** you approve the plan.
2. **Lanes.** One task per lane, with dependencies, and up to *N* workers in parallel, each in its own child worktree. When a lane reports, the conductor merges it, runs the checks and starts the lanes that are now ready.
3. **Review.** A reviewer reports findings with `file:line`, severity and the owning lane.
4. **Feedback.** The conductor verifies each finding and sends it to the owning lane, whose worker reopens and fixes it. This repeats for up to *R* rounds. The conductor then shows you the result and routes your feedback the same way.

   **Gate:** you approve the PR.
5. **PR.** It pushes the branch and runs `gh pr create` (a draft by default) with a body covering the decisions, lanes, review rounds, test evidence and known issues.

### How the agents talk to each other

Each task spec starts with a role tag and ends with the text `role_protocol` returns:

```
[intake-factory role=lane run=<run id> lane=api board="/abs/path/.intake-factory/<slug>/board.md"]
```

That protocol tells each worker:
- **Board:** read it first and on every wake, to see who owns which paths and what the current contracts are.
- **Progress:** post notes with `orca orchestration task-update --note`.
- **Contracts:** before changing anything another lane uses, send a `contract: …` handoff to the conductor. The conductor records it on the board and forwards it to the lanes that use it.
- **Peer questions:** ask another lane directly at `dispatch:<id>`, taken from the board.
- **Blockers:** use `orca orchestration ask`. Workers never ask you directly and never run an intake.

A worker whose task has the tag but not the protocol calls `role_protocol` itself.

## Settings

| Setting | Default | Meaning |
| --- | --- | --- |
| Run intakes | on | Turns the plugin off without uninstalling it. |
| Add the protocol to Claude Code sessions | on | Turns the terminal `--append-system-prompt` injection on or off. |
| Feature intake | non-trivial | `always` runs it for every feature request. |
| Questions per round | 8 | |
| Decision log folder | empty | For example `docs/intake`: each intake's answers and plan are saved there. |
| Agent for the interview commands | `claude` | The agent the palette commands start. |
| Delivery after the intake | full | `off`: the agent builds alone after the intake. |
| Lanes running at once | 4 | |
| Agent for lanes / reviews | empty | Empty uses the conductor's agent for lanes, and a different installed agent for reviews. |
| Review rounds | 2 | |
| Approve the plan / Approve before the PR | on | The two human gates. |
| Open the PR as a draft | on | |

Commands:
- **Intake Factory: Set up this project (interview, then pipeline)**
- **Intake Factory: Build a new feature (interview, then pipeline)**
- **Intake Factory: Show status**

## Limits

- **Port:** the MCP server listens on the fixed port `127.0.0.1:47713`. If another process holds it, the worker retries every 5 s and logs the clash (`orca plugin logs <plugin-key>`).
- **Local files only:** the plugin reads files only on this machine. For SSH, WSL and runtime workspaces it doesn't inspect the folder and serves a generic brief, so the agent does the analysis itself.
- **Peer messages:** messages between lanes (`send --to dispatch:<peer>`) rely on Orca allowing worker-to-worker mail. The protocol falls back to the conductor.

## Develop

```sh
npm ci
npm run lint                     # Biome lint and format check; npm run format fixes it
npm run typecheck                # tsc (Orca transpiles without checking)
npm test                         # orca plugin test .: factory, classifier, hook, command-line and MCP tests
npm run validate                 # orca plugin validate .
npm run types                    # refresh and stage the committed Orca typings in .orca/types
orca plugin dev watch .          # load into Orca; needs your approval of the access it asks for
```

CI runs `lint`, `typecheck` and `npm run test:ci` on every push and pull request. `test:ci` runs the pure tests in `src/factory/*.test.ts` on plain Node through a small `orca/testing` shim in `scripts/ci/`. Tests that need Orca's test harness, such as the worker tests in `src/worker.test.ts`, live outside `src/factory/` and run only locally with `npm test`: run it before you push.

Agent instructions, the code style and the release steps are in [AGENTS.md](AGENTS.md).

## License

MIT
