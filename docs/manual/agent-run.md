# An agent starts an agent

An agent whose tools name `agent_run` hands work to a fresh agent and waits for its answer, as a skill does when it asks for a fresh subagent: the new agent opens in a pane below the one that started it, works with nothing of its conversation, and its report comes back as the tool's result.
Then it ends and its pane closes, and the person's Pi shows no note for it.
The built-in `implementer` has `agent_run`, for the reviewers and provers its skills run.

## Entry points

- An agent file whose `tools:` line names `agent_run`, such as the built-in `implementer`, started with `/agent`.
- Its model calls `agent_run` with an agent file's name, or a one-off agent's name with a capital letter first, and a task; `work` adds write, edit and bash.
- Several `agent_run` calls in one message run at once.

## Steps

Preconditions: open a Pi pane beside `P1`; it is the user's Pi, "Main".
In `P1`, make an agent that has `agent_run` from the reviewer's file:

```sh
mkdir -p agents/caller && sed -e 's/^name: reviewer$/name: caller/' -e 's/^description: .*$/description: Hands work to other agents./' -e 's/^tools: .*$/tools: read, grep, find, ls, agent_run/' agents/reviewer/agent.md > agents/caller/agent.md
```

- **An agent starts an agent and gets its answer.** In the Pi pane, run `/agent caller Use agent_run to start the agent Echo with the task: Reply with the single word pelican, then call agent_report with state done and the text the code word is pelican. When agent_run returns, reply with the code word its result names, in capital letters, and nothing else.`
  The Pi pane prints `caller opened beside this pane as t<n>; it is working on your task.`, and a pane whose header reads `caller` opens to its right.
  In the caller's pane, a call `agent_run Echo` shows the task's first line below it, and is followed by its result, which starts `echo is done:` and holds `the code word is pelican`; the caller answers `PELICAN`.
  Take a screenshot: the panes are `P1`, the Pi pane and the caller's pane; the pane `echo` ran in has closed.
  In the Pi pane, no note names `echo`.
- **An agent that ends without a report comes back as an error.** In the Pi pane, run `/agent caller Use agent_run to start the agent Mute with the task: Reply with the single word hush. Do not call agent_report. When agent_run returns, reply with the first line of what it returned, word for word.`
  The Pi pane prints `caller is already running beside this pane as t<n>; it got your task.`
  The caller's pane shows the `agent_run` call coming back as an error, and the caller answers `mute stopped without a report: ended its turn without a report (done). Its screen when it stopped:`.
  The panes are still `P1`, the Pi pane and the caller's pane.
- **Two agents at once.** In the Pi pane, run `/agent caller Make two agent_run tool calls in the same message, not one after the other: start Alpha with the task Call agent_report with state done and the text alpha, and Beta with the task Call agent_report with state done and the text beta. Then reply with both results' texts, comma-separated, and nothing else.`
  The caller's pane shows two `agent_run` calls, one result holding `alpha` and one holding `beta`, and the caller answers `alpha, beta` or `beta, alpha`.
  The panes are still `P1`, the Pi pane and the caller's pane.
- **Only agents whose tools name it have agent_run.** In the Pi pane, run `/agent Lister List the names of every tool you can call, comma-separated, then call agent_report with state done and that list.`
  A note `lister is done:` appears in the Pi pane, and its list names `read` and `agent_report` but not `agent_run`.

## Behind it

The agents `agent_run` started have ended and are removed from the lab's core, while the caller still runs as a child of the Pi pane.
In `P1`, run `hc ls --all | grep -cE 'echo|mute|alpha|beta'`.
It prints `0`.
Then run `hc get caller | grep -oE '"parent":"t[0-9]+"|"state":"live"'`.
It prints `"parent":"t<m>"`, where `t<m>` is the Pi pane's terminal, and `"state":"live"`.

## Gotchas

- The lab waits for every working agent before its next action, so the pane an `agent_run` agent works in is closed by the time the lab looks: read the caller's pane for the result.
- A one-off agent runs on the caller's model; the agents in the steps answer in a few seconds.
- The lab cannot see where the pane of an `agent_run` agent opens; `pnpm check` checks that the first goes below the caller's pane and the next below the newest.
- `agent_run`'s call shows the agent and the task's first line, and its result may be cut short: press `ctrl+o` in the caller's pane to read them whole.
- The caller may call `agent_report` when it is done, which makes a note `caller is done: …` in the Pi pane; that is the caller's own report, not one of the agents it started.
