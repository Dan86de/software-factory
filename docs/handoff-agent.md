# Handoff: building /agent

Read this first in a new session, then [architecture.md](architecture.md).
It says where the factory stands, what `/agent` is for, what is still open, and how to build it.

## Where things stand

software-factory is a Pi package at `~/github/software-factory`, public at https://github.com/Dan86de/software-factory, installed into Pi from that folder.
Herdr is the workspace, Pi is the harness, and the skills in `~/github/skills` are the method.
agents-hq and the run-feature skill are retired: nothing here may depend on them.

What works today:

- `/lab <task>` checks something in a private Herdr Lab from Pi and leaves evidence in `.scratch/verify/<run>/`.
- `/split` branches a conversation into a new Pi in a new Herdr pane.
- `factory-lab verify | doctor | list | stop` runs the lab from a shell or an agent; Pi puts it on the PATH of the shells it starts.
- The repo has its own verify skill (`.agents/skills/verify/`) and manual (`docs/manual/`), proven by two fresh agents.
- `pnpm check` runs the typecheck and 30 tests.

Roadmap position: steps 1 to 3 of [architecture.md](architecture.md#roadmap) are done; `/agent` is step 4.

## What /agent is for

`/agent` puts a second Pi to work beside the one you talk to (Main), in a pane of your own Herdr, on your real project.
It is the "use an agent" host; `/lab` is the "test an agent" host and `/factory` will be the "run a feature" host, and all three start agents the same way.

What a person should be able to do:

1. Open an agent beside Main: `/agent reviewer`, or a one-off `/agent Notes Keep agreed decisions in notes.md`.
   A pane opens to the right, running Pi with that agent's job, model and tools.
2. Give it work, or let it watch.
   A dispatched agent gets a task and works on it; a watching agent (such as a critic) reads Main's prompts and replies as they happen and comments in its own pane.
3. Get results back without losing control of Main.
   The agent reports when it is done or stuck; the report reaches Main without interrupting a running reply and without touching what you are typing.
4. See every agent and take one over.
   Agents are Herdr terminals: they show in Herdr's agent list under Main, report working, blocked, done or error by themselves, and a person can click in and type.
5. Stop them.
   `/agent stop <name>`, closing the pane, or ending Main ends them.

What an agent is: a Markdown file whose frontmatter says how Pi starts it and whose body is its job.

```markdown
---
name: reviewer
description: Reviews a change against the repo's standards in a context that did not write it.
model: claude-bridge/claude-opus-5-5
thinking: high
tools: read, grep, find, ls, bash
---

Run the review-change skill on the diff you are given.
Report with hc send to the terminal that started you when you are done or stuck.
```

Agents come from three places, a later one replacing an earlier one of the same name: built in (this package's `agents/`), the user's (`~/.agents/agents/`), and the project's (`.agents/agents/<name>/agent.md`, only when Pi trusts the project).
An agent runs skills; it never holds a procedure.
Planned built-ins: critic, implementer, reviewer, prover, and driver (the lab agent, which today runs as `pi -p` and should become an agent like the others).

What /agent is not:

- not a sandbox: an agent works on the real project with real tools; read-only tools are the default, and `--work` opts into write, edit and bash
- not an orchestrator: sequencing agents through a feature is `/factory`
- not a test: checking an agent against expectations is `lab test <agent>`, roadmap step 5

## The Herdr and Pi pieces to build on

Use these before writing anything new; [architecture.md](architecture.md#herdr-and-pi-primitives) has the full table.

- Start: `hc run --bg --name <agent> --cwd <project> -- <pi> --model … --thinking … --tools … --append-system-prompt <job.md> "<first task>"`.
  hc makes it a child of Main (`$HC_TERMINAL_ID`): it ends with Main unless `--outlive-parent`.
- Show: `herdr-app do terminal.keep --terminal <t> --place right` gives it a pane beside Main.
- Status: Pi reports working, blocked, done, error and idle to Herdr itself; `hc get`, `hc wait <t>`, `hc wait --children`, `hc events`.
- Talk: `hc send <t> <text>`; an agent reports with `hc send <parent>`.
- Read: `hc read <t>`.
- Stop: `hc kill <t>`, then `hc rm <t>`.
- Inside Pi: `pi.registerCommand`, `pi.registerTool`, `pi.sendMessage` with `deliverAs: "nextTurn"`, the `input` event, `message_end` (to watch Main), `agent_settled`.
- `hc --skill` and `herdr-app --skill` print Herdr's own guides; `~/dev/pi` and `~/dev/herdr-app` are source clones.
- Prior art: [herdr-pi-role](https://github.com/johnlindquist/herdr-pi-role) (`/agent` beside Main, a fork of Main's conversation, watching through `message_end`, findings sent back one at a time).
  Learn from it; do not copy it.

## Decisions to settle first

Run the interview skill on these; each has a recommendation to push against.

1. **How a report reaches Main.**
   `hc send` types into Main and starts a turn there, interrupting the person.
   Recommendation: a handler on Main's `input` event catches text tagged `<hc from="t7 name">`, shows it as a note, and hands it to Main with the next prompt (`deliverAs: "nextTurn"`).
   Prove first that hc's typed text reaches the `input` event, and how it interacts with an unsent draft (hc waits up to 60 seconds for a person's draft).
2. **Dispatched, watching, or both in the first version.**
   Recommendation: dispatched first (one task, one report), then the critic as the first watching agent in its own slice.
3. **What the agent starts from.**
   An empty conversation with its job and task, or a fork of Main's conversation, as herdr-pi-role does.
   Recommendation: empty for dispatched agents, a fork for watching ones.
4. **Where definitions live and their exact format.**
   `.agents/agents/<name>/agent.md` needs a row in the skills' project file contract (`~/github/skills/.agents/conventions.md`) before any agent reads it.
5. **Default model and tools.**
   Recommendation: the agent file decides; without one, Main's model and read-only tools; `--work` for write, edit and bash.
6. **Placement.**
   Recommendation: a pane to the right of Main; a second agent splits that pane down, so Main keeps its width.
7. **How an agent runs a skill.**
   The skills say "call the Skill tool"; Pi has none.
   Recommendation: the first task names the skill (`/skill:review-change …`), and the skills' convention gains a harness-neutral wording.
8. **The lab's driver.**
   Whether the lab agent moves onto the same launcher in this feature or in `lab test <agent>`.

## How to build it

Through the pipeline, on a branch in its own worktree:

1. `/skill:interview` on `/agent` with the decisions above, which writes `spec/features/agent/decisions.md`.
2. `/skill:write-spec`, then `/skill:write-slices`.
3. `/skill:implement-slice` per slice, each proven with this repo's verify skill.
   `/agent` needs its own `docs/manual/agent.md`, written in the same PR as the behaviour.
4. `/skill:review-change`, `/skill:prove-change`, `/skill:pr-brief` to close the branch.

## Things that will bite

- **One checkout, one session.**
  Another session ran `git checkout main` in this checkout while work sat on a branch.
  Work in `git worktree add ../software-factory-<branch>`.
- **`hc send` is not typing.**
  It wraps the text in `<hc from=…>` tags, so a slash command sent with it reaches the model as a prompt instead of running.
  Type a command with `hc keys`, one key per character, then `enter`.
- **`hc keys` types a bare capital as lowercase** and has no key for shifted symbols or non-ASCII; send capitals as `shift+<letter>`.
- **Name Pi by its full path in `hc run`.**
  The core's PATH found an older Pi (1.6.1) before `~/.pi/agent/bin/pi` (1.8.0).
- **hc notes arrive as input.**
  A child's exit or blocked state is typed into its parent as an `<hc>` line; start helpers with `--no-notify` when you wait on them anyway.
- **Labs are listed for the whole computer.**
  Parallel verify runs see each other in `factory-lab list`, `doctor` and `/lab stop`.
- **Evidence ignores untracked files.**
  The lab copies tracked files only: `git add` a new file before a run that needs it.
- **A session started before an install has no `factory-lab` on PATH.**
  `/reload`, or run `bin/factory-lab`.

## Rules that do not change

- Never an em dash; one sentence per line in Markdown; no agent attribution in commits.
- Reproduce a bug end to end before fixing it, and prove a change in the running product.
- Be picky about what the screens show: fix what looks off, or report it upstream when it is Pi's or Herdr's.
- Prefer quality, simplicity and long-term maintainability over development cost.
