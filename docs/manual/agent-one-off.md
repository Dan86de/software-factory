# One-off agents, --work and skills

A user tries an agent before writing its file: `/agent Notes <job>`, a name with a capital letter first, starts a one-off agent called `notes` on their Pi's own model, with read-only tools, already working on the job.
`/agent --work …` gives any agent write, edit and bash on top of its tools, and a task that starts with `/skill:<name>` runs that skill in the agent.

## Entry points

- `/agent <Name> <job>` typed in Pi running in a pane of the Herdr app, where `<Name>` starts with a capital letter.
- `/agent <Name> <task>` or `/agent <name> <task>` while that one-off agent runs: the task goes to it.
- `/agent --work <name> <task>` and `/agent --work <Name> <job>`.
- A task or job that starts with `/skill:<name>`.

## Steps

Preconditions: open a Pi pane beside `P1`; it is the user's Pi, "Main".

- **Start a one-off agent.** In the Pi pane, run `/agent Notes Reply with the single word noting, then call agent_report with state done and the text noted.`
  The Pi pane prints `notes opened beside this pane as t<n>; it is working on your task.`
  A new pane opens to the right of the Pi pane, its header reading `notes`, and without anything typed into it shows the job as its first message and answers `noting`.
  A one-line note `notes is done: noted` appears in the Pi pane, below the `notes opened` line.
  The footer of the new pane names the same model as the Pi pane's footer.
- **Give the one-off agent more work.** In the Pi pane, run `/agent notes Reply with the word you replied with before, in capital letters.`
  The Pi pane prints `notes is already running beside this pane as t<n>; it got your task.`, with the same `t<n>` as before, and no new pane opens.
  The notes pane answers `NOTING`.
  Then run `/agent stop Notes`: the Pi pane prints `notes stopped.`, and the notes pane closes.
- **Run a skill in an agent.** In `P1`, add a skill to the project:

  ```sh
  mkdir -p .agents/skills/codeword && printf -- '---\nname: codeword\ndescription: Says the code word.\n---\n\nReply with the single word pelican, and nothing else.\n' > .agents/skills/codeword/SKILL.md
  ```

  In the Pi pane, run `/agent reviewer /skill:codeword`.
  The Pi pane prints `reviewer opened beside this pane as t<r>; it is working on your task.`
  The reviewer's pane shows the `codeword` skill as its first message, not the text `/skill:codeword`, and answers `pelican`.
  Then run `/agent stop reviewer`: the Pi pane prints `reviewer stopped.`
- **Give an agent write tools.** In the Pi pane, run `/agent --work Scribe Use your write tool to write the word hello to the file scribe.txt, then call agent_report with state done and the text written.`
  The Pi pane prints `scribe opened beside this pane as t<s>; it is working on your task.`, and then a note `scribe is done: written`.
  In `P1`, `cat scribe.txt` prints `hello`.
- **More tools only when an agent starts.** In the Pi pane, run `/agent --work Scribe Reply with the single word again.`
  The Pi pane prints a warning that starts `scribe is already running beside this pane as t<s>, and its tools are set when it starts`, and the scribe's pane gets no new message.

## Behind it

A one-off agent has the read-only tools, and `--work` adds write, edit and bash.
In `P1`, run `hc get scribe | grep -oE '"--tools","[^"]*"'`.
It prints `"--tools","read,grep,find,ls,write,edit,bash,agent_report"`.
Then, in the Pi pane, run `/agent stop scribe`, then `/agent Reader Reply with the single word reading.`, and once the new pane answers, in `P1`, run `hc get reader | grep -oE '"--tools","[^"]*"'`.
It prints `"--tools","read,grep,find,ls,agent_report"`.

## Gotchas

- A one-off agent's name is typed with a capital letter first, which tells it from an agent file, and runs in lower case: Herdr's header, the notes and `hc get` show `notes`.
- `/agent notes …` in lower case reaches a running one-off agent, but starts nothing when none runs: no agent file is called `notes`.
- A skill an agent runs must be in a place Pi finds skills, such as the project's `.agents/skills/`, before the agent starts.
- `hc get` takes an agent's name or its terminal address.
