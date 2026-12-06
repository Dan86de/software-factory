## Decision record: /agent

**Pain**: Daniel wants to build agents on top of his skills repository and workflow, and there is no way yet to put a second Pi to work beside Main on the real project.
**Wedge**: one dispatched agent in a pane beside Main, started from an agent file that sets its model, which reports back to Main when it is done or stuck.
**Premise**: a report can reach Main without interrupting a running reply and without touching an unsent draft.
A probe in a private hc core showed that `hc send` breaks this: after up to 60 seconds of draft wait it pastes the report onto the draft and presses Enter.
The premise survives by never typing into Main: reports travel as hc documents and Main's extension reads them through `hc events`.

### Settled

- **Kind of agent in v1**: dispatched only, one task in and one report out.
  Rejected: watching agents (critic, fork of Main) in v1, because the dispatched path is the foundation the rest builds on; watching is the next feature.
- **Model**: set in the agent's file.
  Rejected: a model picker per agent, because each agent is an interactive Pi and Pi's own `/model` already works in its pane.
- **What Main sees when a report arrives**: a one-line note at once, and the full report handed to the model with the person's next prompt (`deliverAs: "nextTurn"`).
  A running reply goes on, the draft stays untouched, and a report never starts a turn in Main.
  Rejected: a report starting a turn in Main, because it starts work the person did not ask for.
- **How a report travels**: the agent calls the `agent_report` tool, which writes an hc document (`factory.report.<terminal>`); Main's extension follows `hc events --children-of $HC_TERMINAL_ID` and turns document changes and the agent's `blocked`, `error` and exit into notes.
  Agents start with `--no-notify`, so hc types nothing into Main.
  Rejected: `hc send` with an `input` handler that splits the merged text and restores the draft with `setEditorText`, because it repairs damage after hc has already submitted the draft, breaks on multi-line drafts and collapsed pastes, and delays every report by the draft wait.
- **One-off agents**: `/agent <Name> <job>` in v1, beside `/agent <name>` from a file; a one-off runs on Main's model.
  Rejected: files only, because a one-off is how a person tries an agent before writing its file, and it costs only an agent file built from what was typed.
- **Tools**: an agent file lists its tools; a one-off gets read-only tools, and `--work` adds write, edit and bash.
  Rejected: full tools by default, because agents work on the real project with no sandbox.
- **Where agent files live**: two places, a later one replacing an earlier one of the same name: built in (`agents/<name>/agent.md` in this package) and the user's (`~/.agents/agents/<name>/agent.md`).
  Both use the folder shape, so `expectations.md` can sit beside `agent.md` later.
  Rejected: project agents (`.agents/agents/<name>/agent.md`), because agents run skills, skills are project-agnostic, and project specifics already reach an agent through the project files the skills read; leaving them out also removes the change to the skills' file contract and the trust question of a cloned repo starting its own agents.
- **Agent file format**: this package's own Markdown format, frontmatter `name`, `description`, `model`, `thinking`, `tools`, and a body that is the job; the launcher builds the `pi` command itself.
  Rejected: hc templates, because they live in one hc config folder with no built-ins, their `command` is a free-form string so `--work` cannot change tools cleanly, and they wrap the first message in an `<hc reach="hc send …">` tag that stops `/skill:` from expanding and asks for the report path this record drops.
- **Giving an agent more work**: `/agent <name> <task>` for a name that is already running sends the task to that agent, which keeps its context; no new pane opens.
  A fresh context is `/agent stop <name>`, then `/agent <name>`.
  Rejected: a new agent per call (`reviewer-2`), because a follow-up usually builds on what the agent already knows, and one agent per name keeps Herdr's agent list readable.
- **Who starts agents**: only the person, through `/agent`.
  Rejected: a tool for Main's model, because Main starting agents on its own is the orchestration `/factory` owns; adding the tool later is cheap, taking it away is not.
- **The lab's driver**: moves onto the same launcher in this feature, as its last slice.
  Rejected: waiting for `lab test <agent>`, because the driver is the launcher's second user, which keeps the launcher from fitting `/agent` alone, and it removes the last `pi -p`.
- **What an agent starts from** (decided for you): an empty conversation with its job and task, no fork of Main; forking matters only to watching agents, which are not in v1.
- **Placement** (decided for you): the first agent opens in a pane to the right of Main, and a second splits that pane down, so Main keeps its width.
- **How an agent runs a skill** (decided for you): the first task names it as `/skill:<name> …`, passed as Pi's positional message, which the probe showed expands and runs; the skills' "call the Skill tool" wording stays as it is.
- **First task delivery** (decided for you): Pi's positional message, not hc's launch task, because hc's launch task arrives wrapped in a tag that stops `/skill:` from expanding and tells the agent to `hc send`.
- **Report tool** (decided for you): `agent_report({ state: "done" | "stuck", text })`, registered only in Pi sessions the launcher started, marked by an environment variable, so Main never has it; the launcher adds one line about it to every job.
  A tool over a `bin/` command because a model calls a tool with a schema more reliably than a command it must remember.
- **An agent that stops without a report** (decided for you): `done`, `blocked`, `error` or exit without a report still gives Main a note ("reviewer stopped without a report: blocked"), and the agent's screen from `hc read` goes in with the next prompt.
- **Several reports before the next prompt** (decided for you): all go in, oldest first.
- **`/agent` with no arguments** (decided for you): a picker of the available agents and their descriptions.
- **Lifetime** (decided for you): agents are children of Main and end with it, without `--outlive-parent`; `/agent stop <name>` runs `hc kill` then `hc rm`, and closing the pane ends the agent too.
- **Pi binary** (decided for you): the launcher starts Pi by its full path, because the core's PATH found an older Pi before `~/.pi/agent/bin/pi`.
- **One Herdr module** (decided for you): `extensions/herdr/` wraps `hc` and `herdr-app` for `/agent`, `/lab` and `/split`, as roadmap step 4 says.

### Terms

- **Main**: the Pi the person talks to, which starts agents with `/agent`.
- **Agent**: an interactive Pi in an `hc` terminal, a child of Main, started from an agent file with one job.
- **Dispatched agent**: an agent given a task, which works on it and reports; the only kind in v1.
- **Watching agent**: an agent that reads Main's prompts and replies as they happen and comments in its own pane; not in v1.
- **Agent file**: `agent.md`, Markdown whose frontmatter (`name`, `description`, `model`, `thinking`, `tools`) says how Pi starts the agent and whose body is its job.
- **One-off agent**: an agent started with a name and a job typed into `/agent`, with no agent file.
- **Launcher**: the one piece of code that turns an agent file and a task into an `hc` terminal running Pi; shared by `/agent` and the lab.
- **Report**: what an agent leaves for Main when it is done or stuck, written by `agent_report` to an hc document and read by Main's extension, never typed into Main.

### Found during recon

- `hc send` pastes text and presses Enter; it waits for a person's unfinished draft up to 60 seconds since their last key (`draft_wait` in `~/.config/herdr-core/config.toml`), then pastes onto the draft: Main received `half draftr2: done` (probe in a private core).
- Text `hc send` types reaches Pi's `input` event with `source: "interactive"`, and with `streamingBehavior: "steer"` while Main is mid-reply; returning `handled` keeps it from the model and leaves the running reply untouched (probe; `~/dev/pi/packages/coding-agent/docs/extensions.md:1110`).
- A send from an agent child arrives tagged `<hc from="t8 reviewer">…</hc>`; a send from a plain `sh` child arrives untagged (probe).
- hc's launch task (`hc run <template> "<task>"`) arrives as `<hc from="t3 main" reach="hc send t3 when done or stuck">job\n\ntask</hc>`, so an agent's own `input` handler sees its task tagged like a report (probe).
- hc types its own notes into the parent as input, such as `<hc>t7 reviewer exited (exit 0). Read: hc read t7</hc>`, and they start a turn in Main unless the child has `--no-notify` (probe).
- `hc run` does not pass the caller's `PI_CODING_AGENT_DIR` to the terminal; a Pi started without it set on the command loads the person's real profile (probe).
- Pi's positional message `"/skill:<name>"` expands the skill and runs it (probe).
- hc has templates in `~/.config/herdr-core/templates/<name>.md` with frontmatter `name`, `description`, `command` (`hc --skill`).
- hc has versioned JSON documents (`doc.set`, `doc.get`, at most 1 MiB), and `hc events` streams terminal facts and document changes, filterable with `--children-of` and `--doc` (`hc schema`, `hc events --help`).
- Pi's extension UI has `setEditorText`, `getEditorText` and `pasteToEditor` (`~/dev/pi/packages/coding-agent/docs/extensions.md:2975`).
- The skills' project file contract has no row for `.agents/agents/` (`~/github/skills/.agents/conventions.md:154-160`), and the skills still say "call the Skill tool" (`~/github/skills/.agents/conventions.md:106-119`).

### Not doing

- Watching agents, the critic and forking Main's conversation: the next feature.
- Project agents (`.agents/agents/`) and any change to the skills' file contract.
- A tool that lets Main's model start agents.
- hc templates as the agent format.
- A sandbox: agents work on the real project.
- `lab test <agent>` and `expectations.md`.
- Changing the skills' "call the Skill tool" wording.

### Accepted breakage

- An agent started with `--work` can conflict with edits Main makes in the same tree, because `/agent` never isolates.
- The lab's driver changes from `pi -p` to an interactive Pi, so lab runs may be slower or look different; the verify verdicts must not change.
- Agents end with Main, so a reviewer does not survive a Pi restart.
- `docs/architecture.md` and `docs/handoff-agent.md` describe project agents and an `hc send` report path until this feature's PR updates them.

### Done means

- Automated (`pnpm check`):
  - Agent files parse, and a user agent replaces a built-in one of the same name.
  - The launcher builds the right `pi` command for model, thinking, tools, `--work`, job and task.
  - A report document becomes one note and one next-turn message.
  - An agent that stops without a report gives the status note.
  - `/agent stop` kills and removes the terminal.
- Verify run on `docs/manual/agent.md` in a lab:
  - `/agent reviewer <task>` opens a pane to the right of Main.
  - The reviewer reports while Main is mid-reply and while a draft sits in Main's editor; the draft is unchanged and Main's reply is not interrupted.
  - The report reaches the model with the next prompt.
  - A second `/agent reviewer <task>` reuses the same agent and pane.
  - A one-off agent works.
  - `/agent stop` and closing the pane both end the agent.
  - `factory-lab verify` gives the same verdicts with the driver as an agent.
- Manual, a person looks at:
  - the layout with two agents, Main keeping its width
  - how the notes read in Main
  - Herdr's agent list showing the agents under Main

### Reversibility

Moving reports from hc documents back to typed sends is cheap, because the transport sits in one module.
The agent file format is the expensive decision once people have their own agents; the signal is repeatedly wanting a field Pi's subagent format does not have.
Moving the lab's driver is reversible inside the same PR; the signal is a verify verdict that changes on an unchanged tree.
