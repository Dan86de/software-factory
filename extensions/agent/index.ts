/**
 * /agent - put an agent to work in a Herdr pane beside this Pi.
 *
 * `/agent <name> <task>` reads the agent file `agents/<name>/agent.md`, starts an interactive Pi
 * on that file's model, thinking level and tools with its job, as an hc child of this Pi, and
 * shows it in a pane to the right. The task is that Pi's first message, so it is already working
 * when the pane opens. Focus stays here.
 *
 * Usage: /agent <name> [task]
 */
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { openChild } from "../herdr/child.ts";
import { currentPiCommand, detectHerdr, piEnv } from "../herdr/herdr.ts";
import { BUILT_IN_AGENTS, findAgent } from "./agents.ts";
import { launchCommand } from "./launch.ts";

const EXAMPLE = "e.g. /agent reviewer review the last commit";
const USAGE = `Usage: /agent <name> [task], ${EXAMPLE}`;

/** `<name> [task]`: the first word is the agent, the rest its task, kept verbatim. */
function parseArgs(raw: string): { name: string; task?: string } | undefined {
	const match = /^(\S+)(?:\s+([\s\S]*))?$/.exec(raw.trim());
	if (!match) return undefined;
	return { name: match[1], task: match[2]?.trim() || undefined };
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
				ctx.ui.notify("/agent runs in a pane of the Herdr app: this Pi is not in one.", "error");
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
					{ name: agent.name, cwd: ctx.cwd, argv: launch.argv, env: launch.env, labels: { "factory.agent": agent.name } },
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
