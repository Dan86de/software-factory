# Spec: /agent

Built from [decisions.md](decisions.md); terms are in [spec/glossary.md](../../glossary.md).

## Problem

Daniel wants to build agents on top of his skills and workflow, and has no way to put a second Pi to work beside Main on the real project.
Today the only other Pi he can open from Pi is `/split`, which copies Main's conversation, has no job, model or tools of its own, and never reports back.
The only agent the package starts itself is the lab's driver, a hidden `pi -p` nobody can watch or take over.
Typing a report into Main with `hc send` is not a way out: a probe in a private core showed it pastes onto an unsent draft after the draft wait and presses Enter, and starts a turn in Main.

## Solution

`/agent` opens one dispatched agent in a pane to the right of Main, started from an agent file (or a one-off name and job) that sets its model, thinking level and tools.
The agent works on its task and, when done or stuck, leaves a report that shows in Main as a one-line note and reaches Main's model with the person's next prompt.
A report never interrupts a running reply, never touches the draft and never starts a turn.
The same name gets follow-up tasks in the same pane, `/agent stop <name>` or closing the pane ends it, and it ends with Main.
The lab's driver starts through the same launcher, as the built-in `driver` agent.

## Current state

- The package registers two extensions, `/lab` and `/split` (`package.json:14`); the RPC test pins exactly those commands (`test/package.test.ts:67`).
  There is no `agents/` folder, no agent file format, no launcher and no `/agent`.
- Herdr code lives inside `/split`: `extensions/split/herdr.ts:73` detects the Herdr app or TUI, and `extensions/split/herdr.ts:98` opens a pane with `herdr-app do pane.split` next to the caller's pane and hands focus back (`extensions/split/herdr.ts:127`).
  It does not use `hc run`, so a split is not a child of Main and does not end with it.
- The lab has its own `hc` and `herdr-app` wrappers, scoped to a lab's core through `labEnv` (`extensions/lab/lab.ts:185`).
  The lab core is configured with `notes = false` (`extensions/lab/lab.ts:608`).
- Finding the Pi binary is duplicated: `currentPiCommand` in `extensions/split/index.ts:396` and `extensions/lab/index.ts:149` run the same program as the current Pi, because `pi` on PATH can be an older install.
  `/split` passes `PATH`, `PI_CODING_AGENT_DIR` and `PI_MANAGED_INSTALL_ROOT` to the new pane (`extensions/split/index.ts:409`); `hc run` does not pass `PI_CODING_AGENT_DIR` on its own.
- The lab's driver is spawned as `pi -p --no-extensions -e driver.ts … --append-system-prompt driver.md` in an empty folder (`extensions/lab/verify.ts:126`).
  The run ends when that process exits (`extensions/lab/verify.ts:162`), and its stdout, kept in `logs/driver.log` (`extensions/lab/verify.ts:124`), becomes the top of `transcript.log` (`extensions/lab/verify.ts:185`).
  Its tools are gated by a `--lab-run` flag (`extensions/lab/driver.ts:39`).
- `docs/architecture.md:89` still lists project agents, and `docs/architecture.md:140` lists the `pi -p` driver as a known gap.
- The manual has no `agent.md` (`docs/manual/README.md:36`); `test/manual.test.ts` requires every feature file to be listed in the README and to have at least three checks.
- Pi offers what Main needs to receive a report quietly: `sendMessage` with `deliverAs: "nextTurn"` queues a message for the next prompt without starting anything (`~/dev/pi/packages/coding-agent/docs/extensions.md:1647`).
- `hc` 0.1.23 has `run --bg --name --cwd --no-notify --label`, `events --children-of --doc`, `kill`, `rm`, `read` and versioned documents.

## Behaviour

1. `/agent` with no arguments shows a picker of the available agents with their descriptions; picking one starts it with no task.
2. `/agent reviewer <task>` opens a pane to the right of Main running Pi as `reviewer`, on the model, thinking level and tools its file sets, already working on the task.
3. A second agent opens below the first agent's pane, and Main keeps its width.
4. Focus stays in Main when an agent opens.
5. Herdr's agent list shows each agent under Main, with its own working, blocked, done or error state.
6. A user agent in `~/.agents/agents/<name>/agent.md` replaces a built-in one of the same name from the package's `agents/<name>/agent.md`.
7. `/agent Notes <job>` starts a one-off agent named `Notes` with that job, on Main's model and with read-only tools.
8. `/agent --work …` gives the agent write, edit and bash on top of its tools.
9. A task that starts with `/skill:<name>` runs that skill in the agent.
10. When the agent reports, Main shows a one-line note at once, such as `reviewer is done: …`.
11. A report that arrives while Main is replying does not interrupt the reply.
12. A report that arrives while the person has a draft in Main's editor leaves the draft exactly as it was, and nothing is submitted.
13. A report never starts a turn in Main.
14. The person's next prompt reaches Main's model with every report since the last prompt, oldest first.
15. An agent that goes blocked, errors or exits without reporting gives Main a note such as `reviewer stopped without a report: blocked`, and its screen reaches the model with the next prompt.
16. `/agent reviewer <task>` while `reviewer` runs sends the task to that agent, which keeps its context; no new pane opens.
17. `/agent stop reviewer` ends the agent, closes its pane and removes it from Herdr's list.
18. Closing an agent's pane ends the agent.
19. Ending Main ends its agents.
20. Main's model has no tool to start agents and no `agent_report` tool; only agents have `agent_report`.
21. `factory-lab verify` and `/lab` give the same verdicts as before, with the driver running as an interactive Pi in the lab's core.

## Decisions

- **Dispatched agents only.**
  Watching agents (critic, fork of Main) lost because the dispatched path is the foundation they build on; they are the next feature.
- **The agent file sets the model.**
  A model picker per agent lost because each agent is an interactive Pi whose own `/model` works in its pane.
- **A report becomes a note now and a next-turn message later.**
  A report starting a turn in Main lost because it starts work the person did not ask for.
- **Reports travel as hc documents, never typed into Main.**
  The agent's `agent_report` tool writes `factory.report.<terminal>`; Main's extension follows `hc events --children-of $HC_TERMINAL_ID` and turns document changes, `blocked`, `error` and exit into notes.
  Agents start with `--no-notify`, so hc types nothing into Main.
  `hc send` with an `input` handler that splits the merged text and restores the draft lost because it repairs damage after hc has already submitted the draft, breaks on multi-line drafts and collapsed pastes, and delays every report by the draft wait.

  ```ts
  agent_report({ state: "done" | "stuck", text: string })
  ```

- **`agent_report` exists only in Pi sessions the launcher started**, marked by an environment variable, and the launcher adds one line about it to every job.
  A `bin/` command lost because a model calls a tool with a schema more reliably than a command it must remember.
- **One-off agents in v1**, on Main's model.
  Files only lost because a one-off is how a person tries an agent before writing its file.
- **Read-only tools by default; `--work` adds write, edit and bash.**
  Full tools by default lost because agents work on the real project with no sandbox.
- **Agent files live in two places**, built in and the user's, a later one replacing an earlier one, both as `<name>/agent.md` folders so `expectations.md` can sit beside them later.
  Project agents (`.agents/agents/`) lost because skills are project-agnostic and reach project specifics through project files, and leaving them out avoids a change to the skills' file contract and the trust question of a cloned repo starting agents.
- **The package's own Markdown format**, and the launcher builds the `pi` command itself.

  ```markdown
  ---
  name: reviewer
  description: Reviews a change against the repo's standards in a context that did not write it.
  model: claude-bridge/claude-opus-5-5
  thinking: high
  tools: read, grep, find, ls, bash
  ---

  Run the review-change skill on the diff you are given.
  ```

  hc templates lost because they live in one hc config folder with no built-ins, their free-form `command` keeps `--work` from changing tools cleanly, and they wrap the first message in a tag that stops `/skill:` from expanding.
- **One agent per name; more work goes to the running agent.**
  A fresh context is `/agent stop <name>`, then `/agent <name>`.
  A new agent per call (`reviewer-2`) lost because a follow-up usually builds on what the agent already knows, and one per name keeps Herdr's list readable.
- **Only the person starts agents.**
  A tool for Main's model lost because Main starting agents on its own is `/factory`'s orchestration; adding the tool later is cheap, taking it away is not.
- **The lab's driver moves onto the launcher in this feature, as its last slice.**
  Waiting for `lab test <agent>` lost because the driver is the launcher's second user, which keeps the launcher from fitting `/agent` alone, and it removes the last `pi -p`.
- **An agent starts from an empty conversation** with its job and task; forking Main matters only to watching agents.
- **Placement**: the first agent to the right of Main, the next ones splitting that pane down.
- **The first task is Pi's positional message**, so `/skill:<name>` expands; hc's launch task lost because it arrives wrapped in a tag that stops the expansion and tells the agent to `hc send`.
  The skills' "call the Skill tool" wording stays.
- **Lifetime**: agents are hc children of Main without `--outlive-parent`; `/agent stop` runs `hc kill`, then `hc rm`.
- **The launcher starts Pi by the current Pi's full path**, because the core's PATH found an older Pi.
- **One Herdr module**, `extensions/herdr/`, wraps `hc` and `herdr-app` for `/agent`, `/lab` and `/split`.
- **The driver runs in the lab's own core, as a terminal with no pane** (proposed in this spec; the record does not say).
  It never touches the person's Herdr, works when `factory-lab verify` runs from a shell outside Herdr, and stays out of the lab agent's view because the lab lists only terminals with a pane.
  `startVerify` waits on it with `hc wait`, ends it with `hc kill` and `hc rm` once `lab_report` is accepted, and takes the transcript's driver output from `hc read`.
  Running it in the caller's core lost because `factory-lab verify` often has no caller core, and a lab run must never reach the person's Herdr.

## Seams

- **Pure functions under `node --test`**, the shape of `test/checks.test.ts:1`, which tests `extensions/lab/checks.ts` with no Pi or Herdr:
  agent file parsing and the built-in and user precedence; the launcher's `pi` argv for model, thinking, tools, `--work`, job, task and the report marker; and a reducer from recorded `hc events` JSON lines to notes and next-turn messages (one report, several reports in order, blocked, error and exit without a report).
- **The package RPC test**, `test/package.test.ts:66`: the command list becomes `agent`, `lab`, `split`.
- **New: a private headless hc core in `pnpm check`**, with its own `HC_SESSION` and `hc server start`, no app window.
  It proves `/agent stop` kills and removes a real terminal and that a document written as a report arrives through `hc events`.
  No existing seam would do: the pure tests cannot show a terminal is gone, a fake `hc` cannot either, and the lab opens a window, which is too heavy for `pnpm check`.
- **A verify run on a new `docs/manual/agent.md`**, through `factory-lab verify` (`.agents/skills/verify/SKILL.md`).
  Lab terminals carry `HC_TERMINAL_ID`, so `/agent` in a lab Pi starts agents in the lab's core, and `notes = false` there changes nothing because agents run with `--no-notify`.
  The existing `docs/manual/lab.md` and `docs/manual/factory-lab.md` runs are the seam for the driver move.

## Sequence

1. `/agent reviewer <task>` opens a built-in or user agent beside Main, on its file's model, thinking and tools, working on the task; `/agent stop` and closing the pane end it.
2. The agent reports with `agent_report`, and Main shows a note and hands the report to the next prompt, without interrupting a reply or touching a draft; an agent that stops without reporting gives a note too.
3. `/agent reviewer <task>` on a running agent sends it the task; a second agent splits the first agent's pane down.
4. One-off agents, `--work`, and the `/agent` picker.
5. The lab's driver runs as the built-in `driver` agent in the lab's core, with unchanged verdicts.

## Out of scope

- Watching agents, the critic and forking Main's conversation.
- Project agents (`.agents/agents/`) and any change to the skills' file contract.
- A tool that lets Main's model start agents.
- hc templates as the agent format.
- A sandbox or worktree isolation for agents.
- `lab test <agent>` and `expectations.md`.
- Changing the skills' "call the Skill tool" wording.
- Built-ins other than `driver` and the `reviewer` the manual needs (critic, implementer, prover).

## Accepted breakage

- An agent started with `--work` can conflict with edits Main makes in the same tree, because `/agent` never isolates.
- Lab runs may be slower or look different with an interactive driver; the verdicts must not change.
- Agents end with Main, so a reviewer does not survive a Pi restart.
- `docs/architecture.md` and `docs/handoff-agent.md` describe project agents and an `hc send` report path until this feature's PR updates them.

## Done means

- **Automated**:
  - `pnpm check` passes, with tests that:
    - parse agent files and let a user agent replace a built-in one of the same name;
    - build the right `pi` command for model, thinking, tools, `--work`, job and task;
    - turn a report document into one note and one next-turn message, and several reports into messages oldest first;
    - turn blocked, error and exit without a report into the status note;
    - show `agent` among the package's commands;
    - in a private hc core, see `/agent stop` kill and remove the terminal.
  - verify `docs/manual/agent.md`:
    - `/agent reviewer <task>` opens a pane to the right of Main, and focus stays in Main;
    - the reviewer reports while Main is mid-reply, the reply finishes uninterrupted, and a one-line note appears;
    - the reviewer reports while a draft sits in Main's editor, the draft is unchanged and nothing is submitted;
    - the next prompt's answer shows the model received the report;
    - a second `/agent reviewer <task>` reuses the same pane, and the agent's answer shows it kept its context;
    - a second agent opens below the first one;
    - a one-off `/agent Notes <job>` starts and reports;
    - `/agent stop reviewer` closes the pane, and closing a pane ends its agent.
  - verify `docs/manual/lab.md` and `docs/manual/factory-lab.md` give the same verdicts as on `main`, with the driver as an agent.
- **Manual**:
  - the layout with two agents, Main keeping its width;
  - how the notes read in Main;
  - Herdr's agent list showing the agents under Main, in the person's own Herdr.
