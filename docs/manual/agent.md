# The /agent command

A user puts an agent to work beside their Pi: `/agent <name> <task>` starts the agent its file describes, on that file's model, thinking level and tools, in a new Herdr pane to the right, already working on the task, while the user keeps typing in their own Pi.

## Entry points

- `/agent <name> <task>` typed in Pi running in a pane of the Herdr app.
- `/agent <name>` with no task: the agent starts and waits for its first message.
- `/agent <name> <task>` while that agent runs: the task goes to it, in its pane, and it keeps what it already knows.
- A second agent with another name: its pane opens below the first agent's pane.
- The built-in agents in the package's `agents/<name>/agent.md`; `reviewer` is one.

## Steps

Preconditions: open a Pi pane beside `P1`; it is the user's Pi, "Main".

- **Start the reviewer on a task.** In the Pi pane, run `/agent reviewer Reply with the single word reviewing.`
  Within half a minute the Pi pane prints `reviewer opened beside this pane as t<n>; it is working on your task.`
  A new pane opens to the right of the Pi pane, under that terminal address, running Pi.
  Without anything typed into it, it shows the task `Reply with the single word reviewing.` as its first message and answers `reviewing`.
- **See where it opened.** Take a screenshot.
  It shows, from left to right, the shell `P1`, the Pi pane and the reviewer's pane, whose header reads `reviewer`.
  The Pi pane, not the reviewer's, has the focus outline.
  The sidebar's agent list counts both Pis: `Agents 2`.
- **Give the reviewer more work.** In the Pi pane, run `/agent reviewer Which single word did you just reply with? Reply with that word in capital letters.`
  The Pi pane prints `reviewer is already running beside this pane as t<n>; it got your task.`, with the same `t<n>` as before.
  No new pane opens: the panes are still `P1`, the Pi pane and the reviewer's pane.
  The reviewer's pane shows the task as a new message below its first answer, and answers `REVIEWING`: it remembered its first task.
- **Open a second agent below the first.** In `P1`, make a second agent from the reviewer's file, then read how wide the Pi pane and the reviewer's pane are:

  ```sh
  mkdir -p agents/helper && sed 's/^name: reviewer$/name: helper/' agents/reviewer/agent.md > agents/helper/agent.md
  for t in $(hc get reviewer | grep -oE '"parent":"t[0-9]+"' | cut -d'"' -f4) reviewer; do hc get $t | grep -oE '"(address|cols|rows)":("[^"]*"|[0-9]+)' | paste -sd' ' -; done
  ```

  It prints one line for the Pi pane's terminal `t<m>` and one for the reviewer's `t<n>`, each with its `cols` and `rows`.
  In the Pi pane, run `/agent helper Reply with the single word helping.`
  The Pi pane prints `helper opened beside this pane as t<h>; it is working on your task.`, and the new pane answers `helping`.
  Take a screenshot: from left to right it shows `P1`, the Pi pane, and one column with the reviewer's pane on top and the helper's pane, whose header reads `helper`, below it.
  In `P1`, run the `for` line again with `helper` added after `reviewer`.
  The Pi pane's `cols` is the same as before: it kept its width.
  The helper's `cols` equals the reviewer's, and the reviewer's `rows` is about half what it was.
  Then, in the Pi pane, run `/agent stop helper`: it prints `helper stopped.`, and the helper's pane closes.

## Behind it

The reviewer runs on its file's model and thinking level, it is a child of Main in Herdr's agent list, and focus stayed in Main.
In `P1`, run `hc get reviewer | grep -oE '"(parent|name)":"[^"]*"|claude-bridge/claude-opus-5-5|"high"'`.
It prints `"name":"reviewer"`, the model `claude-bridge/claude-opus-5-5`, `"high"`, and `"parent":"t<m>"`, where `t<m>` is the Pi pane's terminal; `agents/reviewer/agent.md` sets that model and thinking level.
Then run this, which prints one line per pane of the lab: its terminal, its name, whether it has the focus, its state in Herdr's agent list, and the agents under it.

```sh
node -e 'const x=c=>JSON.parse(require("child_process").execFileSync("herdr-app",[c],{encoding:"utf8"}));const f=x("status").focused_pane;for(const s of x("ls").spaces)for(const b of s.tabs)for(const t of b.terminals)console.log(t.terminal,t.name??"-",t.pane===f?"focused":"-",t.status??"-","agents:",t.sub_agents.join(" ")||"none")'
```

The line for `t<m>` says `focused` and `agents: t<n>`: Main kept the focus and has the reviewer under it.
The line for `t<n>` starts `t<n> reviewer -`, then the reviewer's own state, such as `done` or `idle`, and ends `agents: none`.

## Gotchas

- `/agent` needs the Herdr app: in the Herdr TUI or outside Herdr it says so and starts nothing.
- The Pi footers show the model's display name, such as `Claude Opus 5.5`, and a narrow pane cuts off the thinking level: read the model and level from `hc get`.
- The sidebar's agent list folds idle agents into a group the lab cannot open; read the tree from `herdr-app ls`.
- The new pane narrows the Pi pane: its earlier text stays cut off at the old width.
- The agent's first answer takes a few seconds after its pane opens.
- The step makes a second agent, `helper`, from the reviewer's file in the copy's `agents/` folder, so it answers as cheaply as the reviewer: the built-in `implementer` only takes implement-slice tasks.
- `hc get` takes an agent's name or its terminal address; the Pi pane has no name, so it is read by its address.
