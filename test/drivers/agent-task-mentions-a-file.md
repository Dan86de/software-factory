# An agent's task that starts with a file

Behaviour 2 of spec/features/agent/spec.md: `/agent reviewer <task>` opens a pane to the right of Main running the reviewer, already working on the task.
A task may start with a file the person points the agent at, as `@README.md`, the way they write a prompt in Pi.

## Entry points

- `/agent <name> <task>` typed in Pi running in a pane of the Herdr app, the task starting with `@<file>`.

## Steps

Preconditions: open a Pi pane beside `P1`; it is the user's Pi, "Main".

- **Start the reviewer on a task that starts with a file.** In the Pi pane, run `/agent reviewer @README.md Reply with the first heading of this file, and nothing else.`
  Within half a minute the Pi pane prints `reviewer opened beside this pane as t<n>; it is working on your task.`, and no line saying `reviewer did not start`.
  A new pane opens to the right of the Pi pane, under that terminal address, running Pi.
  Without anything typed into it, it works on the task and answers with the first heading of `README.md`.
- **The reviewer still runs.** In `P1`, run `hc ls | grep -c '"name":"reviewer"'`.
  It prints `1`: the reviewer runs.
- **Stop it.** In the Pi pane, run `/agent stop reviewer`.
  The Pi pane prints `reviewer stopped.`, and the reviewer's pane closes.
