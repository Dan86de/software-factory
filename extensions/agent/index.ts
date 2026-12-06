/**
 * /agent - put an agent to work in a Herdr pane beside this Pi.
 *
 * `/agent <name> <task>` reads the agent file `agents/<name>/agent.md`, starts an interactive Pi
 * on that file's model, thinking level and tools with its job, as an hc child of this Pi, and
 * shows it in a pane to the right. The task is that Pi's first message, so it is already working
 * when the pane opens. Focus stays here.
 *
 * `/agent stop <name>` ends that agent and removes it from Herdr, which closes its pane. Closing
 * the pane ends the agent too, and agents end with this Pi: hc ends a child with its parent.
 *
 * An agent reports with its `agent_report` tool, which only Pis the launcher started have. Each
 * report shows here as a one-line note in the conversation at once, and reaches the model with the
 * person's next prompt, oldest report first: it interrupts no reply, leaves the editor alone and
 * starts nothing. An agent that goes blocked, errors or exits without reporting makes a note such
 * as `reviewer stopped without a report: blocked` the same way, and its screen reaches the model.
 *
 * Usage: /agent <name> [task] | /agent stop <name>
 */
import type { ExtensionAPI, Theme } from "@earendil-works/pi-coding-agent";
import { type Component, Text, truncateToWidth } from "@earendil-works/pi-tui";
import { Type } from "typebox";
import { type Following, writeDoc } from "../herdr/api.ts";
import { endChild, openChild } from "../herdr/child.ts";
import { currentPiCommand, detectHerdr, piEnv } from "../herdr/herdr.ts";
import { BUILT_IN_AGENTS, findAgent, STOP } from "./agents.ts";
import { followReports } from "./follow.ts";
import { agentLabels, launchCommand, REPORT_ENV, REPORT_TOOL } from "./launch.ts";
import { type Note, noteParts, type Report, REPORT_STATES, reportDoc, reportMessage } from "./reports.ts";

const EXAMPLE = "e.g. /agent reviewer review the last commit";
const USAGE = `Usage: /agent <name> [task], ${EXAMPLE}; /agent stop <name> ends it`;
const NOT_IN_HERDR = "/agent runs in a pane of the Herdr app: this Pi is not in one.";

type Args = { stop: false; name: string; task?: string } | { stop: true; name?: string };

/** `stop [name]`, or `<name> [task]`: the first word is the agent, the rest its task, kept verbatim. */
function parseArgs(raw: string): Args | undefined {
	const match = /^(\S+)(?:\s+([\s\S]*))?$/.exec(raw.trim());
	if (!match) return undefined;
	const rest = match[2]?.trim() || undefined;
	if (match[1] === STOP) return { stop: true, name: rest };
	return { stop: false, name: match[1], task: rest };
}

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
	/** One agent starts at a time: a second /agent while one is starting is refused. */
	let starting = false;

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
			(note) => {
				pi.appendEntry<Note>(NOTE_ENTRY, note);
				// Queued for the person's next prompt, after any earlier report: it starts nothing.
				pi.sendMessage(reportMessage(note), { deliverAs: "nextTurn" });
			},
			{
				onTrouble: (why) => {
					if (why !== lastTrouble) ctx.ui.notify(`Agent reports: ${why}`, "warning");
					lastTrouble = why;
				},
			},
		);
	});
	pi.on("session_shutdown", () => {
		following?.stop();
		following = undefined;
	});

	// Only a Pi the launcher started is an agent, and only an agent reports.
	if (process.env[REPORT_ENV]) {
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
	}

	pi.registerCommand("agent", {
		description: `Put an agent to work in a pane beside this one. ${EXAMPLE}`,
		handler: async (raw, ctx) => {
			const args = parseArgs(raw);
			if (!args) {
				ctx.ui.notify(USAGE, "warning");
				return;
			}
			if (args.stop) {
				if (!args.name || /\s/.test(args.name)) {
					ctx.ui.notify("Usage: /agent stop <name>, e.g. /agent stop reviewer", "warning");
					return;
				}
				if (detectHerdr() !== "app") {
					ctx.ui.notify(NOT_IN_HERDR, "error");
					return;
				}
				const ended = await endChild(pi.exec.bind(pi), args.name, agentLabels(args.name));
				if (!ended.ok) ctx.ui.notify(`${args.name} did not stop: ${ended.error}`, "error");
				else if (!ended.ended.length) ctx.ui.notify(`There is no agent called ${args.name} beside this pane.`, "warning");
				else ctx.ui.notify(`${args.name} stopped.`, "info");
				return;
			}
			let agent;
			try {
				agent = findAgent(args.name, [BUILT_IN_AGENTS]);
			} catch (error) {
				ctx.ui.notify(`The agent file is broken: ${error instanceof Error ? error.message : String(error)}`, "error");
				return;
			}
			if (!agent) {
				ctx.ui.notify(`There is no agent called ${args.name}. ${USAGE}`, "warning");
				return;
			}
			if (detectHerdr() !== "app") {
				ctx.ui.notify(NOT_IN_HERDR, "error");
				return;
			}
			if (starting) {
				ctx.ui.notify("An agent is already starting; wait for it to open.", "warning");
				return;
			}

			starting = true;
			ctx.ui.setStatus("agent", `Agent: starting ${agent.name}…`);
			try {
				const launch = launchCommand(agent, args.task, currentPiCommand(), piEnv());
				const opened = await openChild(
					pi.exec.bind(pi),
					{ name: agent.name, cwd: ctx.cwd, argv: launch.argv, env: launch.env, labels: agentLabels(agent.name) },
					"right",
				);
				if (!opened.ok) {
					ctx.ui.notify(`${agent.name} did not start: ${opened.error}`, "error");
					return;
				}
				const working = args.task ? "; it is working on your task" : "";
				ctx.ui.notify(`${agent.name} opened beside this pane as ${opened.terminal}${working}.`, "info");
			} finally {
				starting = false;
				ctx.ui.setStatus("agent", undefined);
			}
		},
	});
}
