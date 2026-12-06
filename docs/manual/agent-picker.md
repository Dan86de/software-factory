# Picking an agent

A user who does not remember their agents' names types `/agent` alone: Pi lists every agent with its description, and the one they pick starts in a pane beside their Pi with no task, waiting for its first message.
The list holds the package's built-in agents and the user's own from `~/.agents/agents/<name>/agent.md`, where a user agent replaces a built-in one of the same name.

## Entry points

- `/agent` with no arguments, typed in Pi running in a pane of the Herdr app.
- An agent the user wrote in `~/.agents/agents/<name>/agent.md`: it is in the list, and replaces a built-in agent of the same name.

## Steps

Preconditions: open a Pi pane beside `P1`; it is the user's Pi, "Main".

- **See the agents.** In `P1`, make a second agent from the reviewer's file, with its own description:

  ```sh
  mkdir -p agents/helper && sed -e 's/^name: reviewer$/name: helper/' -e 's/^description: .*$/description: Helps with whatever it is asked./' agents/reviewer/agent.md > agents/helper/agent.md
  ```

  In the Pi pane, run `/agent`.
  A list titled `Start an agent` opens, with `helper - Helps with whatever it is asked.` above `reviewer - Reviews a change against the repo's standards in a context that did not write it.`
  No pane has opened yet: the panes are still `P1` and the Pi pane.
- **Leave without picking.** Press `esc`.
  The list closes, the Pi pane prints nothing new, and no pane opens.
- **Pick an agent.** In the Pi pane, run `/agent` again, move to the `reviewer` line and press `enter`.
  The Pi pane prints `reviewer opened beside this pane as t<n>.`, with no words about a task.
  A new pane opens to the right of the Pi pane, its header reading `reviewer`, running Pi with an empty conversation: no message has been sent to it, and it waits for input.
  The Pi pane, not the reviewer's, has the focus outline.
- **Pick an agent that is already running.** In the Pi pane, run `/agent`, move to the `reviewer` line and press `enter`.
  The Pi pane prints `reviewer is already running beside this pane as t<n>; give it a task with /agent reviewer <task>.`, with the same `t<n>` as before.
  No new pane opens, and the reviewer's pane gets no message.

## Behind it

The picked reviewer is a child of the Pi pane in Herdr's agent list, started with no first message.
In `P1`, run `hc get reviewer | grep -oE '"parent":"t[0-9]+"|"--","[^"]*"'`.
It prints `"parent":"t<m>"`, where `t<m>` is the Pi pane's terminal, and nothing else: the reviewer's command has no `"--"` followed by a first message.

## Gotchas

- The lab's Pi shares the person's home folder, so the list also shows any agents in their own `~/.agents/agents/`: read the list for `helper` and `reviewer`, not for exactly two lines.
- Never write to `~/.agents/agents/` in a run: it is the person's own folder; a user agent replacing a built-in one is checked by `pnpm check`.
- `/agent` needs the Herdr app: in the Herdr TUI or outside Herdr it says so and shows no list.
- The agent's Pi takes a few seconds to draw after its pane opens.
- `hc get` takes an agent's name or its terminal address.
