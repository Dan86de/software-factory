# Reports from an agent

An agent the user put to work with `/agent` tells them when it is done or stuck: its report shows in their Pi as a quiet one-line note, such as `reviewer is done: …`, the moment it arrives, and reaches their Pi's model with their next prompt, oldest report first.
A report never interrupts a reply in progress, never touches what the user is typing, and never starts a turn.
An agent that goes blocked, errors or exits without a report makes a note the same way, such as `reviewer stopped without a report: exited`, and its screen reaches the model with the next prompt.

## Entry points

- An agent started with `/agent <name> <task>` calls its `agent_report` tool when it is done or stuck; only Pis that `/agent` started have that tool.
- The note shows in the Pi that started the agent.
- The user's next prompt in that Pi carries every report since their last prompt to its model.
- An agent that stops without a report, because it waits on a dialog, hits an error or exits, makes a note in the Pi that started it.

## Steps

Preconditions: open a Pi pane beside `P1`; it is the user's Pi, "Main".

- **A report while Main is idle.** In the Pi pane, run `/agent reviewer Run the bash command sleep 20, then call agent_report with state done and the text slept.`
  The Pi pane prints `reviewer opened beside this pane as t<n>; it is working on your task.`, and once the reviewer is done, a one-line note `reviewer is done: slept` appears below that line.
  Then run `/agent stop reviewer`; the Pi pane prints `reviewer stopped.`
- **A report while Main replies.** Type `Run the bash command sleep 60, then reply with the single word finished.` in the Pi pane without pressing `enter`.
  Then, in one key press call, press `enter`, `up`, `up`, `up` and `enter`: the first `enter` starts Main's turn, the three `up`s recall the `/agent reviewer Run the bash command sleep 20, …` command, and the last `enter` starts the reviewer while Main works.
  In the Pi pane's conversation, a new `reviewer opened beside this pane` line and then the note `reviewer is done: slept` appear after Main's `sleep 60` command and before its answer.
  Main's turn goes on without an error and answers `finished`.
- **A report while a draft waits.** In the Pi pane, run `/agent stop reviewer`, then press `up` until the editor shows the `/agent reviewer Run the bash command sleep 20, …` command.
  Then, in one key press call, press `enter`, then `m`, `y`, `space`, `d`, `r`, `a`, `f` and `t`: the reviewer starts, and `my draft` sits in the editor while it works.
  A new `reviewer opened beside this pane` line and then the note `reviewer is done: slept` appear in the Pi pane's conversation, above the editor.
  The editor still holds exactly `my draft`, and no new message or answer appears in the Pi pane.
- **Only agents can report.** In the Pi pane, clear the editor with `ctrl+u`, then send `List the names of every tool you can call, comma-separated, and nothing else.`
  The answer lists tools such as `read` and `bash`, and none of them is `agent_report` or a tool that starts agents.
- **Main hears the report with the next prompt.** In the Pi pane, run `/agent stop reviewer`, then `/agent reviewer Run the bash command sleep 5, then call agent_report with state done and the text the code word is quokka.`
  The note `reviewer is done: the code word is quokka` appears in the Pi pane, and no new message or answer follows it: the report starts no turn.
  Then send `What code word did an agent report to you? Reply with the word only.`
  The answer is `quokka`.
- **An agent that stops without a report.** In the Pi pane, run `/agent stop reviewer`, then `/agent reviewer Run the bash command echo the code word is wombat, then reply with the single word waiting. Do not call agent_report.`
  Wait for the new pane, under the terminal address the Pi pane prints, to answer `waiting`; no note follows in the Pi pane.
  Then, in the reviewer's pane, send `/quit`.
  The note `reviewer stopped without a report: exited` appears in the Pi pane, and no new message or answer follows it.
  In a narrow pane the note is cut short: press `ctrl+o` in the Pi pane to read it whole, then `ctrl+o` again to fold it.
  Then, in the Pi pane, send `What code word did the reviewer's screen show when it stopped? Reply with the word only.`
  The answer is `wombat`.

## Gotchas

- The lab waits for every working agent before its next action, so a report and a reply overlap only when one key press call starts both, as the steps do.
- The note is cut to the pane's width with `…`; `ctrl+o` expands it to the report's whole text.
- An agent reports when its model calls `agent_report`, a few seconds after its last command ends.
- Ending an agent with `/agent stop`, by closing its pane or by closing the Pi that started it makes no note: the user ended it.
