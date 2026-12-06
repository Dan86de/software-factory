# Ending an agent

A user ends an agent they put to work with `/agent`: `/agent stop <name>` ends it and closes its pane, closing the agent's pane ends it, and closing their own Pi ends every agent that Pi started.

## Entry points

- `/agent stop <name>` typed in the Pi that started the agent.
- Closing the agent's pane in Herdr.
- Closing the pane of the Pi that started the agent.

## Steps

Preconditions: open a Pi pane beside `P1`; it is the user's Pi, "Main".

- **Stop the reviewer.** In the Pi pane, run `/agent reviewer Reply with the single word first.` and wait for the new pane, under the terminal address the Pi pane prints, to answer `first`.
  Then, in the Pi pane, run `/agent stop reviewer`.
  The Pi pane prints `reviewer stopped.`, and the reviewer's pane closes: the panes left are `P1` and the Pi pane.
- **Stopping something that is not there.** In the Pi pane, run `/agent stop reviewer` again.
  The Pi pane prints the warning `Warning: There is no agent called reviewer beside this pane.`, and the panes stay as they were.
- **Close the agent's pane.** In the Pi pane, run `/agent reviewer Reply with the single word second.` and wait for its new pane to answer `second`.
  Close the reviewer's pane.
  The panes left are `P1` and the Pi pane, and in `P1`, `hc ls | grep -c '"name":"reviewer"'` prints `0`: no reviewer runs.
- **Close Main.** In the Pi pane, run `/agent reviewer Reply with the single word third.` and wait for its new pane to answer `third`.
  Close the Pi pane.
  The reviewer's pane closes with it: the only pane left is `P1`.

## Behind it

Each reviewer ended, and `/agent stop` also removed the one it stopped from Herdr's records.
In `P1`, run `hc ls | grep -c '"name":"reviewer"'`: it prints `0`, so no reviewer runs.
Then run `hc ls --all | grep -oE '"name":"reviewer"[^}]*'`, which prints every reviewer Herdr still knows.
It prints exactly two lines, for the reviewers of the last two steps, and each contains `"reason":"killed"` and `"state":"finished"`.
No line is for the first reviewer: `/agent stop` removed it.

## Gotchas

- `/agent stop` ends only agents the Pi it is typed in started: a reviewer started from another Pi is not "beside this pane".
- `hc ls` lists running terminals only; `hc ls --all` adds the ones that ended and were not removed.
