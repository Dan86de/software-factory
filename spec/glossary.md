# Glossary

- **Main**: the Pi the person talks to, which starts agents with `/agent`.
- **Agent**: an interactive Pi in an `hc` terminal, a child of Main, started from an agent file with one job.
- **Dispatched agent**: an agent given a task, which works on it and reports.
- **Watching agent**: an agent that reads Main's prompts and replies as they happen and comments in its own pane.
- **Agent file**: `agent.md`, Markdown whose frontmatter (`name`, `description`, `model`, `thinking`, `tools`) says how Pi starts the agent and whose body is its job.
- **One-off agent**: an agent started with a name and a job typed into `/agent`, with no agent file.
- **Launcher**: the one piece of code that turns an agent file and a task into an `hc` terminal running Pi; shared by `/agent` and the lab.
- **Report**: what an agent leaves for Main when it is done or stuck, written by `agent_report` to an hc document and read by Main's extension, never typed into Main.
