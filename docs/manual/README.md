# software-factory manual

What software-factory does, feature by feature, and what you should see at each step.
A person reads it as the package's checklist; the verify skill reads it as the recipe for a check.

software-factory is a Pi package used from Pi running in a pane of Herdr.
It adds `/agent`, `/lab` and `/split` to Pi, and the `factory-lab` command to the shells Pi starts.

## Start from a known state

- Start a run with the verify skill: `factory-lab verify docs/manual/<feature>.md`.
  The run opens a private Herdr Lab with one shell pane, `P1`, in a fresh copy of this repository, whose Pi loads that copy of the package.
- Pi panes in the lab start with no conversation.
- The run's own lab is open while it runs: it shows up in `/lab stop` and in `factory-lab doctor` and `list`.

## Driving conventions

- Slash commands go in a Pi pane: open one, wait for its input, then type.
- A command that works on a conversation needs one first: send `Reply with the single word ready.` and wait for `ready`.
- In the lab's shell panes, run this repository's command as `bin/factory-lab`: only shells Pi starts have `factory-lab` on PATH.
- Panes are narrow in a lab, so long lines wrap; quoted output is how the text starts, read across the wrap.
- Every step and every `Behind it` line is a check; an entry point with no step of its own is not driven.
- Start a fresh run per feature file.

## Feature file shape

The feature's name, one paragraph on what a user gets, then in order:

1. `Entry points`: every way a user reaches the feature.
2. `Steps`: the user's action, the command that performs it, and what you should see.
3. `Behind it`: the state the steps leave, and how to read it.
4. `Gotchas`: what wastes a run or makes a check lie.

Only user paths, commands, state and what proves it: no implementation details.

## Features

- [The /agent command](./agent.md): putting an agent to work in a Herdr pane beside your Pi, from its agent file, giving it more work, and stacking a second agent below the first.
- [Picking an agent](./agent-picker.md): `/agent` alone, listing the built-in agents and your own from `~/.agents/agents/` with their descriptions, and starting the one you pick with no task.
- [One-off agents, --work and skills](./agent-one-off.md): trying an agent with no file on your Pi's model and read-only tools, giving an agent write tools with `--work`, and running a skill in an agent with `/skill:<name>`.
- [Reports from an agent](./agent-report.md): an agent's report as a one-line note in the Pi that started it and in its model's next prompt, never interrupting a reply or a draft, and a note when an agent stops without one.
- [An agent starts an agent](./agent-run.md): `agent_run`, an agent handing work to a fresh agent beside it and getting its report back as the answer, one at a time or several at once.
- [Ending an agent](./agent-end.md): `/agent stop`, closing the agent's pane, and closing the Pi that started it.
- [The /lab command](./lab.md): hints, the guide, stopping, and checking something in a private lab from Pi, with the evidence it leaves.
- [The /split command](./split.md): branching a conversation into a new Pi in a new Herdr pane.
- [factory-lab](./factory-lab.md): the lab from a shell or an agent: help, the doctor, refusing what is not a feature file, and a verify run with its evidence.
