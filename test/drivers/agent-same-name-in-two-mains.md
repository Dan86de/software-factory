# The same agent beside two Pis

Behaviour 2 of spec/features/agent/spec.md: `/agent reviewer <task>` opens a pane to the right of Main running Pi as `reviewer`, already working on the task.
An agent is a child of the Main that started it, so a person with two Pis open can put a reviewer to work beside each.

## Entry points

- `/agent <name> <task>` typed in each of two Pis running in panes of the Herdr app.

## Steps

Preconditions: open a Pi pane beside `P1`, the first Pi; then open a second Pi pane, the second Pi.

- **Start a reviewer beside the first Pi.** In the first Pi pane, run `/agent reviewer Reply with the single word first.`
  Within half a minute the first Pi pane prints `reviewer opened beside this pane as t<n>; it is working on your task.`
  A new pane opens beside the first Pi pane, running Pi, and answers `first`.
- **Start a reviewer beside the second Pi.** In the second Pi pane, run `/agent reviewer Reply with the single word second.`
  Within half a minute the second Pi pane prints `reviewer opened beside this pane as t<m>; it is working on your task.`, with a `t<m>` other than the first reviewer's `t<n>`, and no line saying `reviewer did not start`.
  Another new pane opens beside the second Pi pane, running Pi, and answers `second`.
- **Each Pi stops its own reviewer.** In the second Pi pane, run `/agent stop reviewer`, then in the first Pi pane, run `/agent stop reviewer`.
  Each Pi pane prints `reviewer stopped.`
