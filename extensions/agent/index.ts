/**
 * /agent - put an agent to work in a Herdr pane beside this Pi.
 *
 * `/agent <name> <task>` reads the agent file `<name>/agent.md`, the person's own in
 * `~/.agents/agents/` before the package's built-in one in `agents/`, starts an interactive Pi
 * on that file's model, thinking level and tools with its job, as an hc child of this Pi, and
 * shows it in a pane to the right, or below the newest agent's pane when one is already open, so
 * this Pi keeps its width. The task is that Pi's first message, so it is already working when the
 * pane opens. Focus stays here. `/agent` alone shows the agents with their descriptions, and
 * starts the one picked with no task.
 *
 * There is one agent per name: `/agent <name> <task>` while that agent runs sends it the task, as
 * if typed in its pane, and it keeps what it already knows. A fresh one is `/agent stop <name>`
 * first.
 *
 * `/agent <Name> <job>`, a name with a capital letter first, starts a one-off agent with no agent
 * file: on this Pi's model, with read-only tools, the job its first message. `/agent --work …`
 * gives the agent write, edit and bash on top of its tools. A task or job that starts with
 * `/skill:<name>` runs that skill in the agent.
 *
 * `/agent stop <name>` ends that agent and removes it from Herdr, which closes its pane. Closing
 * the pane ends the agent too, and agents end with this Pi: hc ends a child with its parent, and
 * this Pi ends them as it quits, when the terminal it ran in stays.
 *
 * An agent reports with its `agent_report` tool, which only Pis the launcher started have. Each
 * report shows here as a one-line note in the conversation at once, and reaches the model with the
 * person's next prompt, oldest report first: it interrupts no reply, leaves the editor alone and
 * starts nothing. An agent that goes blocked, errors or exits without reporting makes a note such
 * as `reviewer stopped without a report: blocked` the same way, and its screen reaches the model.
 *
 * An agent may also start agents of its own with `agent_run`, when its tools name it: the tool
 * starts the agent in a pane below its own, waits for its report, returns it and ends the agent.
 *
 * Usage: /agent | /agent [--work] <name> [task] | /agent [--work] <Name> <job> | /agent stop <name>
 */
import type { ExtensionAPI, Theme } from "@earendil-works/pi-coding-agent";
import { type Component, Text, truncateToWidth } from "@earendil-works/pi-tui";
import { Type } from "typebox";
import { type Following, writeDoc } from "../herdr/api.ts";
import { endChild, killLabelledChildren, openChild, runningChild, sendToChild } from "../herdr/child.ts";
import { currentPiCommand, detectHerdr, piEnv } from "../herdr/herdr.ts";
import { AGENT_DIRS, type AgentDefinition, agentName, findAgent, isOneOffName, listAgents, oneOffAgent, STOP, USER_AGENTS } from "./agents.ts";
import { parseArgs, WORK } from "./args.ts";
import { followReports } from "./follow.ts";
import { AGENT_LABEL, agentLabels, launchCommand, REPORT_ENV, REPORT_TOOL, RUN_TOOL } from "./launch.ts";
import { type Note, noteParts, type Report, REPORT_STATES, reportDoc, reportMessage } from "./reports.ts";
import { runAgent, runResult } from "./run.ts";

const EXAMPLE = "e.g. /agent reviewer review the last commit";
const USAGE = `Usage: /agent [--work] <name> [task], ${EXAMPLE}; /agent alone picks an agent; /agent [--work] <Name> <job> starts a one-off agent; /agent stop <name> ends it`;
const NOT_IN_HERDR = "/agent runs in a pane of the Herdr app: this Pi is not in one.";

/** Where this process keeps its report marker once it has taken it out of the environment. */
const MARKER = Symbol.for("software-factory.agent");

/** The custom entry a report note is: in the conversation, never in the model's context. */
const NOTE_ENTRY = "agent-report";

/**
 * A note on one line, cut to the pane's width; expanded (ctrl+o), the report's whole text. A
 * stopped agent's screen is for the model only: drawn at the agent's width, it would bury the note.
 */
function noteView(note: Note, expanded: boolean, theme: Theme): Component {
	const { agent, status, text, line } = noteParts(note);
	const head = `${theme.fg("accent", agent)} ${theme.fg("muted", status)}`;
	if (expanded) return new Text(`\n${head}${text ? `\n${text}` : ""}`, 1, 0);
	const styled = line ? `${head} ${theme.fg("muted", line)}` : head;
	return { render: (width) => ["", ` ${truncateToWidth(styled, Math.max(1, width - 2))}`], invalidate() {} };
}

export default function (pi: ExtensionAPI) {
	/** What /agent is doing, such as `starting reviewer`: one at a time, so a second /agent meanwhile is refused. */
	let busy: string | undefined;
	/** Notes that arrive while /agent starts an agent, held so they show after the line saying it opened. */
	let held: Note[] | undefined;

	const showNote = (note: Note) => {
		pi.appendEntry<Note>(NOTE_ENTRY, note);
		// Queued for the person's next prompt, after any earlier report: it starts nothing.
		pi.sendMessage(reportMessage(note), { deliverAs: "nextTurn" });
	};

	pi.registerEntryRenderer<Note>(NOTE_ENTRY, (entry, { expanded }, theme) => (entry.data ? noteView(entry.data, expanded, theme) : undefined));

	// Every Pi in the Herdr app hears its agents' reports, from the moment its session starts.
	let following: Following | undefined;
	pi.on("session_start", (_event, ctx) => {
		const parent = process.env.HC_TERMINAL_ID;
		if (detectHerdr() !== "app" || !parent) return;
		following?.stop();
		let lastTrouble = "";
		following = followReports(
			parent,
			(note) => (held ? held.push(note) : showNote(note)),
			{
				onTrouble: (why) => {
					if (why !== lastTrouble) ctx.ui.notify(`Agent reports: ${why}`, "warning");
					lastTrouble = why;
				},
			},
		);
	});
	pi.on("session_shutdown", async (event) => {
		following?.stop();
		following = undefined;
		// Agents end with this Pi, even when the terminal it ran in, such as a shell, stays.
		if (event.reason === "quit" && detectHerdr() === "app") await killLabelledChildren(pi.exec.bind(pi), AGENT_LABEL);
	});

	// Only a Pi the launcher started is an agent, and only an agent reports. The marker is this
	// Pi's alone: a Pi or a lab its shell starts is no agent, so nothing started from here inherits it.
	// It is kept on the process, as Pi loads this extension again on /reload, /new and /resume.
	const marked = globalThis as { [MARKER]?: string };
	marked[MARKER] ??= process.env[REPORT_ENV] ?? "";
	delete process.env[REPORT_ENV];
	if (marked[MARKER]) {
		pi.registerTool({
			name: REPORT_TOOL,
			label: "Report",
			description:
				'Leave your report for the Pi that started you: state "done" when the task is finished, "stuck" when you need the person; text says what you found or what you need. It shows there as a note at once, and reaches its model with the next prompt there. Call it once per task, at the end.',
			promptSnippet: "Report to the Pi that started you when you are done or stuck",
			parameters: Type.Object({
				state: Type.Union(REPORT_STATES.map((state) => Type.Literal(state))),
				text: Type.String({ description: "What you found, or what you need from the person." }),
			}),
			async execute(_call, params) {
				const terminal = process.env.HC_TERMINAL_ID;
				if (!terminal) throw new Error("This Pi is not running in an hc terminal (no HC_TERMINAL_ID), so there is no Pi to report to.");
				const report: Report = { state: params.state, text: params.text };
				await writeDoc(reportDoc(terminal), report);
				return { content: [{ type: "text", text: "Reported: it shows as a note in the Pi that started you, and reaches its model with the next prompt there." }], details: {} };
			},
		});

		pi.registerTool({
			name: RUN_TOOL,
			label: "Run agent",
			description: [
				"Start a fresh agent on a task and wait for its report, which comes back as this tool's result; the agent then ends.",
				"Use it when a skill asks for a fresh subagent, or for work that must not share your context.",
				"The agent knows nothing of your conversation and returns only its report: the task must hold everything it needs, with absolute paths, and say what to put in the report.",
				"agent is an agent file's name, such as reviewer, or a one-off agent's name with a capital letter first, such as Prover, which runs on your model with read-only tools.",
				"work adds write, edit and bash to its tools.",
				"Several calls in one message run at once; each needs its own name.",
				"It may take many minutes. An agent that stops without a report comes back as an error with its screen.",
			].join(" "),
			promptSnippet: "Start a fresh agent on a task and get its report back",
			parameters: Type.Object({
				agent: Type.String({ description: "An agent file's name, such as reviewer, or a one-off agent's name with a capital letter first, such as Prover." }),
				task: Type.String({ description: "Its first message: everything it needs, and what to put in its report." }),
				work: Type.Optional(Type.Boolean({ description: "Add write, edit and bash to its tools." })),
			}),
			// A task is a whole brief: folded, the call shows the agent and the task's first line.
			renderCall(args, theme, context) {
				const head = `${theme.fg("toolTitle", theme.bold(RUN_TOOL))} ${theme.fg("accent", String(args.agent ?? ""))}${args.work ? theme.fg("muted", " with write, edit and bash") : ""}`;
				const task = String(args.task ?? "").trim();
				if (context.expanded) return new Text(task ? `${head}\n${theme.fg("dim", task)}` : head, 0, 0);
				const first = task.split("\n", 1)[0] ?? "";
				const more = task.includes("\n") ? theme.fg("muted", ` (${task.split("\n").length} lines)`) : "";
				return {
					render: (width) => [truncateToWidth(head, width), ...(first ? [truncateToWidth(`${theme.fg("dim", first)}${more}`, width)] : [])],
					invalidate() {},
				};
			},
			async execute(_call, params, signal, onUpdate, ctx) {
				if (detectHerdr() !== "app") throw new Error("agent_run starts agents in panes of the Herdr app, and this Pi is not in one.");
				const note = await runAgent(params, {
					exec: pi.exec.bind(pi),
					dirs: AGENT_DIRS,
					cwd: ctx.cwd,
					model: ctx.model && `${ctx.model.provider}/${ctx.model.id}`,
					pi: currentPiCommand(),
					env: piEnv(),
					signal,
					onStarted: (name, terminal) =>
						onUpdate?.({ content: [{ type: "text", text: `${name} is working beside you as ${terminal}; waiting for its report.` }], details: {} }),
				});
				return { content: [{ type: "text", text: runResult(note) }], details: {} };
			},
		});
	}

	pi.registerCommand("agent", {
		description: `Put an agent to work in a pane beside this one. ${EXAMPLE}`,
		handler: async (raw, ctx) => {
			/** Whether this Pi is outside the Herdr app, saying so when it is. */
			const outsideApp = () => {
				if (detectHerdr() === "app") return false;
				ctx.ui.notify(NOT_IN_HERDR, "error");
				return true;
			};
			/** Whether /agent is still busy with an earlier call, saying so when it is. */
			const waiting = () => {
				if (!busy) return false;
				ctx.ui.notify(`Wait: /agent is still ${busy}.`, "warning");
				return true;
			};
			let args = parseArgs(raw);
			if (!raw.trim()) {
				if (outsideApp() || waiting()) return;
				const { agents, broken } = listAgents(AGENT_DIRS);
				if (broken.length) ctx.ui.notify(`Left out of the list, broken: ${broken.join("; ")}`, "error");
				if (!agents.length) {
					ctx.ui.notify(`There are no agents to pick: write one as ${USER_AGENTS}/<name>/agent.md. ${USAGE}`, "warning");
					return;
				}
				const options = agents.map((agent) => `${agent.name} - ${agent.description}`);
				const picked = agents[options.indexOf((await ctx.ui.select("Start an agent", options)) ?? "")];
				if (!picked) return;
				args = parseArgs(picked.name);
			}
			if (!args) {
				ctx.ui.notify(USAGE, "warning");
				return;
			}
			if (args.stop) {
				if (args.work) {
					ctx.ui.notify(`${WORK} is for starting an agent: /agent ${STOP} <name> takes only the name.`, "warning");
					return;
				}
				if (!args.name || /\s/.test(args.name)) {
					ctx.ui.notify("Usage: /agent stop <name>, e.g. /agent stop reviewer", "warning");
					return;
				}
				if (outsideApp()) return;
				const name = agentName(args.name);
				const ended = await endChild(pi.exec.bind(pi), name, agentLabels(name));
				if (!ended.ok) ctx.ui.notify(`${name} did not stop: ${ended.error}`, "error");
				else if (!ended.ended.length) ctx.ui.notify(`There is no agent called ${name} beside this pane.`, "warning");
				else ctx.ui.notify(`${name} stopped.`, "info");
				return;
			}
			const oneOff = isOneOffName(args.name);
			let agent: AgentDefinition | undefined;
			try {
				agent = oneOff ? oneOffAgent(args.name, ctx.model && `${ctx.model.provider}/${ctx.model.id}`, AGENT_DIRS) : findAgent(args.name, AGENT_DIRS);
			} catch (error) {
				const why = error instanceof Error ? error.message : String(error);
				ctx.ui.notify(oneOff ? `No one-off agent started: ${why}.` : `The agent file is broken: ${why}`, oneOff ? "warning" : "error");
				return;
			}
			// A running agent gets more work by its name even when no file has it: a one-off is `notes` once it runs.
			const name = agent?.name ?? agentName(args.name);
			if (outsideApp()) return;
			if (waiting()) return;

			const doing = (what: string) => {
				busy = what;
				ctx.ui.setStatus("agent", `Agent: ${what}…`);
			};
			doing(`starting ${name}`);
			try {
				const exec = pi.exec.bind(pi);
				const running = await runningChild(exec, name, agentLabels(name));
				if (!running.ok) {
					ctx.ui.notify(`${name} did not start: ${running.error}`, "error");
					return;
				}
				if (running.terminal) {
					const beside = `${name} is already running beside this pane as ${running.terminal}`;
					if (args.work) {
						ctx.ui.notify(`${beside}, and its tools are set when it starts: /agent ${STOP} ${name} first, then /agent ${WORK} ${args.name} <task>.`, "warning");
						return;
					}
					if (!args.task) {
						ctx.ui.notify(`${beside}; give it a task with /agent ${name} <task>.`, "info");
						return;
					}
					doing(`sending your task to ${name}`);
					const sent = await sendToChild(exec, running.terminal, args.task);
					if (!sent.ok) ctx.ui.notify(`${name} did not get your task: ${sent.error}`, "error");
					else ctx.ui.notify(`${beside}; it got your task.`, "info");
					return;
				}
				if (!agent) {
					ctx.ui.notify(`There is no agent called ${args.name}; a one-off agent's name starts with a capital letter. ${USAGE}`, "warning");
					return;
				}
				if (oneOff && !args.task) {
					ctx.ui.notify(`A one-off agent needs a job, e.g. /agent ${args.name} summarise the open TODOs.`, "warning");
					return;
				}
				held = [];
				const launch = launchCommand(agent, args.task, currentPiCommand(), piEnv(), { work: args.work });
				const opened = await openChild(exec, { name: agent.name, cwd: ctx.cwd, argv: launch.argv, env: launch.env, labels: agentLabels(agent.name) });
				if (!opened.ok) {
					ctx.ui.notify(`${agent.name} did not start: ${opened.error}`, "error");
					return;
				}
				const working = args.task ? "; it is working on your task" : "";
				ctx.ui.notify(`${agent.name} opened beside this pane as ${opened.terminal}${working}.`, "info");
			} finally {
				busy = undefined;
				ctx.ui.setStatus("agent", undefined);
				const notes = held ?? [];
				held = undefined;
				for (const note of notes) showNote(note);
			}
		},
	});
}
