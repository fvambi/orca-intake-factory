# Intake Factory

An [Orca](https://github.com/stablyai/orca) plugin that makes agents **analyse first, then ask, then deliver**.

![A feature request goes through intake questions, a plan, two lanes, two focused reviewers and a draft PR, while the status bar follows each phase](docs/demo.gif)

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
- read your workspaces and the status of their agents;
- launch agents;
- its own settings and storage (where it keeps run progress);
- desktop notifications.

## How it reaches every agent

| Layer | Reaches | What it does |
| --- | --- | --- |
| **MCP server** `intake-factory` (served by the plugin worker on `127.0.0.1:47713`) | Every agent Orca launches: chats, terminal CLIs and orchestration workers | Its instructions carry the protocol into each agent's system prompt. Its tools are listed below. |
| `agent.launch.before` hook | Terminal Claude Code launches | Adds the full session protocol with `--append-system-prompt`. Rewrites the launch prompt that Orca passes after `--` into an intake request. |
| `agent.prompt.before` hook | Prompts Orca types into terminal agents | Adds the intake to feature and setup prompts, and the role protocol to tagged worker tasks. |

Orca's chats and orchestration workers are "structured" sessions that plugin hooks don't see, which is why the MCP server is the main mechanism. A status bar item (**Intake**) keeps the worker, and with it the MCP server, running while the plugin is enabled.

### MCP tools

| Tool | Who calls it | What it does |
| --- | --- | --- |
| `intake_brief` | The agent you talk to | Returns the brief for a workspace: what was detected, the questions, the asking rules and the pipeline. Takes `kind`, `workspace_path`, `request` and an optional GitHub `issue`. |
| `record_decisions` | The agent, after your go-ahead | Appends the settled questions to the decisions file, so later intakes don't ask them again. |
| `run_status` | The conductor | Reports the run's phase, lanes and review round. Returns budget warnings, and at phase `pr` a run summary for the PR body. |
| `resume_brief` | A conductor started by **Resume** | Returns where a stopped run stood and how to continue it. |
| `role_protocol` | Workers | Returns the rules for a role: lane or reviewer. |

## The intake

`intake_brief` builds each brief from a factory (`src/factory/`):

```
workspace ──► Snapshot ──► Detectors ──► Profile (signals) ──► Question packs ──► Brief (+ pipeline)
```

- **Detectors** (`detectors.ts`) turn top-level files into signals: Node, TypeScript, React, Next.js, Laravel, Pest, Python, Django, Go, Rust, Docker, monorepo and more. An `orca-plugin.json` marks an Orca plugin, and a `tsconfig.json` counts as TypeScript even without a `package.json`.
- **Question packs** (`packs.ts`) declare the intake kinds they serve (`project`, `feature`) and the signals that switch them on (`when`) or off (`unless`). A Laravel repository, for example, gets "Blade, Livewire or Inertia?".
- **Starter kit** (`starters.ts`): project intakes recommend CI, lint, format and test tools for the detected stack (ESLint, Prettier and Vitest for Node; Pint, Pest and Larastan for Laravel; Ruff and pytest for Python; and so on), plus an AGENTS.md and an .editorconfig. The `foundation` lane sets up what you choose. With no stack detected yet, the brief shows the whole table.
- **Phases** (`pipeline.ts`) and **roles** (`roles.ts`) are data too. `createIntakeFactory().registerDetector(...).registerPack(...)` and `createRoleRegistry().register(...)` add or replace them by id.

The agent tailors the questions to the code it read, asks at most *N* per round, and waits for your answers before it writes anything. A repository that holds only scaffolding (git, README, licence) gets the project setup intake before anything else.

To skip the intake, say "skip the questions" or add `[no-intake]`. Typo fixes, one-line changes and questions never trigger it.

### GitHub issues

A prompt that is mostly an issue reference, such as "implement #42" or "work on https://github.com/acme/api/issues/7", starts a feature intake. `#123`, `GH-123`, `owner/repo#123` and issue URLs all count. The agent reads the issue first with `gh issue view`, treats it as the request and asks only what it leaves open. The pull request ends with `Closes <issue>`. The **Build a new feature** command takes an `issue` argument too.

### The decisions file

Each question in a brief carries an id, such as `stack.laravel.tests`. After your go-ahead the agent records what you settled with `record_decisions`:

```markdown
## 2026-12-14 feature: Add CSV export
- [stack.api.contract] API style? → REST, versioned under /v1
```

Later intakes in the workspace skip those questions and list them under **Already settled**. Questions that belong to one request, such as a feature's scope, are asked every time.

The file is `intake-factory/decisions.md` inside the repository's git directory (`.git/` of the main checkout). Every worktree of the repository shares it, so a decision made in one worktree is settled in all of them, and git never commits it. Outside git it falls back to `.intake-factory/decisions.md`, which the plugin adds to `.git/info/exclude`. To share decisions with your team through git, set **Decision log folder** (for example `docs/intake`): the file then lives at `docs/intake/decisions.md`. The plugin writes only inside the workspace. When it cannot write there (a remote workspace), the tool returns the Markdown and the agent appends it itself.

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

   A plan has at most *Lanes per plan* lanes, and states the time budget when you set one.

   **Gate:** you approve the plan.
2. **Lanes.** One task per lane, with dependencies, and up to *N* workers in parallel, each in its own child worktree. When a lane reports, the conductor merges it, runs the checks and starts the lanes that are now ready.
3. **Review.** A reviewer reports findings with `file:line`, severity and the owning lane. With **Review focus** set (one focus per line, such as `correctness`, `security`, `tests`), one reviewer per focus runs at the same time and stays in its focus. Reviewers take the agents in **Agent for reviews** in turn.
4. **Feedback.** The conductor merges the reviewers' findings, removes duplicates, verifies each finding and sends it to the owning lane, whose worker reopens and fixes it. This repeats for up to *R* rounds. The conductor then shows you the result and routes your feedback the same way.

   **Gate:** you approve the PR.
5. **PR.** It pushes the branch and runs `gh pr create` (a draft by default) with a body covering the decisions, lanes, review rounds, test evidence, known issues and the run summary (duration and time per phase).

The conductor reports each phase change with `run_status`. Budgets are warnings, never hard stops: past *Lanes per plan* it must re-plan or get your ok; past the time budget it starts no new lanes and heads for the PR gate; past *Review rounds* the remaining findings go into the PR as known issues. Each warning also arrives once as a notification.

### Status bar and resume

The **Intake** item shows the newest active run: `Intake · demo: Lanes 1/2`, `Intake · demo: Review 2`, or `Intake · demo: waiting for you` at a gate. Its tooltip lists every active run and the MCP server's state. Click it for **Show status**.

A run is **stalled** when Orca lists no agent in its workspace any more (the conductor's session is gone), or when it has sent no report for *Stall warning after* minutes outside the intake and the gates. The item turns into a warning and you get one notification. **Resume the last run here** starts the run's conductor agent again (the same agent, else *Agent for the interview commands*) with a short prompt: it calls `resume_brief`, rebuilds the picture from the board, Orca's task list and inbox, and git, then continues from the phase the run was in. For local workspaces the prompt also names a file with the same brief.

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
| Decision log folder | empty | For example `docs/intake`: holds `decisions.md` and each intake's plan, shared through git. Empty keeps decisions in the repository's git directory, shared by all its worktrees and never committed. |
| Agent for the interview commands | `claude` | The agent the palette commands start. |
| Delivery after the intake | full | `off`: the agent builds alone after the intake. |
| Lanes per plan | 6 | The most lanes a plan may have before the conductor must re-plan or ask you. |
| Lanes running at once | 4 | |
| Agent for lanes / reviews | empty | Empty uses the conductor's agent for lanes, and a different installed agent for reviews. Reviews take a comma list, such as `codex,claude`. |
| Review rounds | 2 | |
| Review focus | empty | One focus per line; each gets its own reviewer. Empty runs one general reviewer. |
| Approve the plan / Approve before the PR | on | The two human gates. |
| Open the PR as a draft | on | |
| Time budget per run (minutes) | 0 | 0 means no limit. |
| Stall warning after (minutes) | 20 | |
| Starter kit for new projects | on | Project intakes recommend CI, lint, format, tests, AGENTS.md and .editorconfig. |

Commands:
- **Intake Factory: Set up this project (interview, then pipeline)**
- **Intake Factory: Build a new feature (interview, then pipeline)**
- **Intake Factory: Resume the last run here**
- **Intake Factory: Show status**: active runs with phase, age, lanes, review round and warnings, plus the MCP server's state.

All three start commands work in SSH workspaces too.

## Limits

- **Port:** the MCP server listens on the fixed port `127.0.0.1:47713`; the manifest names it, so it cannot move. `GET /health` answers `{ name, version, pid }`. When another Orca's Intake Factory holds the port, this one shares that server (its agents get the same tools) and takes over when it exits. When some other program holds it, you get one notification, the status bar shows a warning, and the worker keeps retrying every 5 s.
- **Security:** the server writes files and run state, so it answers local programs only. It refuses requests with an `Origin` header and requests whose `Host` is not `127.0.0.1:47713` or `localhost:47713` (403), which blocks web pages and DNS rebinding, and POSTs that are not `application/json` (415).
- **Paths:** the tools read and write in the Orca workspace that holds the path they get. Because another Orca's agents may call the server, a local folder with a `.git` in it counts too. Anything else gets a brief that was not inspected.
- **Local files only:** the plugin reads files only on this machine. For SSH, WSL and runtime workspaces it doesn't inspect the folder. Prompts there are short: they tell the agent to call `intake_brief`, with a compact list of questions as a fallback, and always fit Orca's 4096-character limit for launch prompts.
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

CI runs `lint`, `typecheck` and `npm run test:ci` on every push and pull request. `test:ci` runs the pure tests (`src/factory/*.test.ts` and the `src/*.test.ts` files that do not use the harness) on plain Node through a small `orca/testing` shim in `scripts/ci/`. Tests that need Orca's test harness, such as `src/worker.test.ts`, run only locally with `npm test`: run it before you push.

Agent instructions, the code style and the release steps are in [AGENTS.md](AGENTS.md).

## License

MIT
