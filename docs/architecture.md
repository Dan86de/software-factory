# Architecture

The software factory takes a feature from a settled decision to a ready PR, with agents doing the work and a person watching and steering.
It is built from three parts, and each owns one thing.

| Part | Owns | Lives in |
| --- | --- | --- |
| **Herdr** | the workspace: where agents run, stay alive and are seen | Herdr.app, herdr-core (`hc`) |
| **Pi** | the harness: one agent is one interactive Pi | `pi`, plus this package's extensions |
| **Skills** | the method: what to do, step by step, in any harness | [`~/github/skills`](https://github.com/Dan86de/skills) |

This repository is the Pi package that joins them.
It holds agents, the places they run, and the code that sequences them.
It never holds a procedure: procedures are skills.

## Rules

- A skill never starts another context, and an agent never holds a procedure.
  Agents run skills; this package decides which agent runs which skill, where and when.
- An agent is an interactive Pi in an `hc` terminal, never `pi -p`.
  It stays watchable, steerable and available for another turn, and a person can take it over.
- `/agent` never isolates, and `/lab` never runs for real.
  An agent opened with `/agent` works on the real project; everything in a lab is thrown away.
- The factory is installed once, globally.
  A project holds only the files the skills' project file contract describes, never factory machinery.
- Progress lives in git.
  What Herdr shows (spaces, tabs, statuses, labels) is a view of the work, never its record.

## What a project holds

```
<repo>/
  AGENTS.md
  spec/                       decisions, specs and slices (interview, write-spec, write-slices)
  docs/manual/                the feature map
  .agents/skills/verify/      how to drive this product like a user (make-verify)
```

A project joins the factory by having a verify skill and a feature map.

## Herdr and Pi primitives

Everything the factory does maps onto something Herdr or Pi already provides.
Build on these before writing new machinery.

| Need | Primitive |
| --- | --- |
| Start an agent | `hc run --bg --name <agent> --cwd <dir> pi --model <m> --thinking <t> --tools <list> --append-system-prompt <job.md> "<task>"` |
| Who owns it | `hc` makes it a child of the terminal that started it (`$HC_TERMINAL_ID`); it ends with its parent unless `--outlive-parent` |
| Show it beside Main | `herdr-app do terminal.keep --terminal <t> --place right`; without a pane it is listed under its parent |
| Give a feature its own place | `herdr-app do space.new --name <slug> --folder <worktree> --focus false`, one tab per session, `tab.settle` when it is finished |
| Know what it is doing | Pi reports its state to Herdr itself (OSC 7501): `working`, `blocked`, `done`, `error`, `idle` |
| Wait for it | `hc wait <t>`, `hc wait --children all`, `hc events`; never sleep or poll |
| Talk to it | `hc send <t> <text>` |
| Ask an agent and wait for the answer | the `agent_run` tool, for agents whose tools name it: the same launcher, `hc events --terminal <t> --doc factory.report.<t>`, then `hc kill` and `hc rm` |
| Hear its report | the agent's `agent_report` tool writes the hc document `factory.report.<t>`; Main follows `hc events --children-of $HC_TERMINAL_ID --doc 'factory.report.*'` and shows each report as a note, then hands it to Main's next prompt with `pi.sendMessage(..., { deliverAs: "nextTurn" })`, never typed into Main; the same follow hears an agent's `blocked`, `error` and exit, and one that owes a report gets a note and hands over its screen from `hc read` |
| Read it | `hc read <t>` |
| Stop it | `hc kill <t>`, then `hc rm <t>`; closing its pane ends it too |
| Mark it | `hc label <t> k=v`; Herdr's own labels use the `herdr.` prefix, ours use `factory.` |
| A board for a run | a Herdr mod shown with `tab.new --mod` |
| Commands and tools inside Pi | `pi.registerCommand`, `pi.registerTool`, `pi.sendMessage`, `pi.appendEntry` |
| Know a Pi turn is final | the `agent_settled` event |
| A private copy of everything | the lab: its own core (`HC_SESSION`), app home (`HERDR_APP_HOME`) and Pi profile |

A result the person asked for and waits on, such as a lab run, is one displayed custom message (`pi.sendMessage` with `triggerTurn: false`) with its own renderer.
A result that arrives on its own while the person may be typing or Main may be replying, such as an agent's report, is a note (`pi.appendEntry`, shown at once, even mid-reply) and a hidden `nextTurn` message for the model, so it never lands inside a reply or starts one.

## Agents

An agent is a Markdown file: frontmatter for how Pi starts it, and a body that is its job.
The format follows Pi's own subagent example, so a Pi user reads it without a guide.

```markdown
---
name: reviewer
description: Reviews a change against the repo's standards in a context that did not write it.
model: anthropic/claude-opus-5-5
thinking: high
tools: read, grep, find, ls, bash
---

Run the review-change skill on the diff you are given.
```

The launcher adds one line to every job: call `agent_report` when done or stuck.

Agents come from two places, and a later one replaces an earlier one with the same name:

1. built in, in this package's `agents/<name>/agent.md`
2. the user's, in `~/.agents/agents/<name>/agent.md`

`/agent` with no arguments lists them with their descriptions.
A project holds no agents: skills reach project specifics through the project's files, so `/agent` reads no `.agents/agents/`, and the skills' file contract stays as it is.

Built-ins, each running one skill; `reviewer` and `implementer` exist, the rest are planned:

| Agent | Runs | Tools |
| --- | --- | --- |
| critic | watches Main during interview and write-spec | read-only |
| implementer | implement-slice, in the feature's worktree | full |
| reviewer | review-change | read-only, plus edits for safe fixes |
| prover | prove-change, in its own worktree | full |
| driver | the project's verify skill, through the lab | lab tools only |

## Hosts

The same agent runs in three places.

| Host | Where | For |
| --- | --- | --- |
| `/agent` | a pane beside Main, in your Herdr | using an agent while you work |
| `/lab` | a private Herdr Lab with a scratch copy of the project | testing an agent or the product from outside |
| `/factory` | one Herdr space per feature, on its worktree | running a feature to a ready PR |

`/factory` is code, not a model.
It reads git trailers and `slices.json`, starts the next agent, waits for it, and owns every push and PR.
These requirements carry over from the retired run-feature skill:

- One worktree per feature on `slices/<slug>`; the main checkout is never touched.
- Agents never push and never call `gh`; only `/factory` does, with a GitHub App token scoped to one repository.
- Progress is read from git, never from what a session printed.
- One fresh agent per slice; two failures in a row on one slice stop the feature.
- An unattended agent settles a question with its own default instead of waiting.
- Nothing unattended runs on the host without explicit consent.

## The lab as a verify driver

A verify run checks a product the way a user would, and keeps the evidence.
`/lab <task>` runs one check from Pi; `factory-lab verify` runs the checks of a feature file of the manual from a shell or an agent, and Pi puts `factory-lab` on the PATH of every shell it starts.

- Every step under `## Steps` of `docs/manual/<feature>.md` is a check, and so is `## Behind it`; the rest is context the lab agent reads first.
- The lab agent marks each check with `lab_check` before acting on it, so each check's evidence holds only its own actions.
- A check is `pass`, `fail` or `not driven`.
  `manual` is never the lab's call: the agent that made the change turns a `fail` into `manual` when the change meant it.
- The run's verdict is the verify skill's: **Done**, **Done, with n not driven**, or **Not done**.
  `factory-lab verify` exits 0, 3 or 1 for those, and 2 when the lab could not finish.
- Evidence goes to `<project>/.scratch/verify/<run>/`: `evidence.md`, the screenshots and `transcript.log`.
  The lab writes it before it stops, so an interrupted run still leaves evidence.
- The lab agent is the built-in `driver` agent, from `agents/lab/driver/agent.md`, which `/agent` neither lists nor starts, started through the agent launcher on the run's model as an interactive Pi in a terminal of the lab's own core, with no parent and no pane.
  The run follows it with `hc events`, ends it with `hc kill` and `hc rm` once `lab_report` is accepted, and keeps its screen in `transcript.log`.
- `factory-lab doctor` is read-only: it checks herdr-core, the Herdr app, Pi, the model and the project, and with a lab ID that lab's core, window, owner and whether its copy is still the project as it is now.

Known gaps:

- Labs are listed for the whole computer, so runs going on at the same time see each other in `factory-lab list`, `doctor` and `/lab stop`; each leaves the others alone.
- Typing key by key (`enter: false`) can type letters, digits, space and unshifted symbols only: `hc keys` has no key for shifted symbols or non-ASCII characters.
  The lab refuses those instead of typing something else; `enter: true` pastes any text.

## Roadmap

1. Done: this repository, with `/lab` and `/split` moved in.
2. Done: the lab as a verify driver.
3. Done: this repository's verify skill, `.agents/skills/verify/`, drives it through `factory-lab`, and `docs/manual/` maps `/lab`, `/split` and `factory-lab`.
4. `/agent`, built through the skills pipeline: agent definitions, one launcher, and the lab's driver as the built-in `driver` agent.
   One Herdr module for `hc` and `herdr-app` comes with it, where both need it.
5. `lab test <agent>` against `expectations.md`.
6. `/factory`.

## Open decisions

1. **How a report reaches Main.**
   An `hc send` to Main arrives as input and starts a turn there.
   herdr-pi-role instead keeps a note for Main's next prompt.
   Pick one before `/agent`.
2. **How a skill reaches another skill in Pi.**
   The skills say "call the Skill tool"; Pi has no such tool and loads a skill by reading it, or with `/skill:name`.
   Agents composing skills makes this rare, but the convention still needs a Pi answer.
   For now `implementer` says it in its job: read the named skill's `SKILL.md` and follow it in the same conversation.
3. **A sandbox for unattended runs.**
   Pi documents Docker, Docker Sandboxes, OpenShell and Gondolin.
   The lab isolates Herdr and Pi but not the filesystem or credentials, so it is not a sandbox.
4. **Where agents live in a project.**
   `.agents/agents/<name>/` needs a row in the skills' file contract.
5. **A fresh subagent inside an agent.** Settled: `agent_run`.
   review-change and prove-change hand their briefs to fresh subagents, and Pi has none.
   An agent whose tools name `agent_run` starts an agent with the launcher `/agent` uses, as its own hc child in a pane below it, waits for its `agent_report` and gets the report back as the tool's result; then the agent ends.
   It is labelled `factory.run`, so the caller's Pi shows no note for it.
   An agent that blocks, errors, ends its turn or is ended without a report comes back as an error with its screen.
