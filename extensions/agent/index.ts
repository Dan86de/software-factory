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
 * Usage: /agent <name> [task] | /agent stop <name>
 */
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { endChild, openChild } from "../herdr/child.ts";
import { currentPiCommand, detectHerdr, piEnv } from "../herdr/herdr.ts";
import { BUILT_IN_AGENTS, findAgent, STOP } from "./agents.ts";
import { agentLabels, launchCommand } from "./launch.ts";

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

export default function (pi: ExtensionAPI) {
	/** One agent starts at a time: a second /agent while one is starting is refused. */
	let starting = false;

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
