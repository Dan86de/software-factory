/**
 * `agent_run`: an agent starts another agent on a task and waits for its report.
 *
 * The agent starts as `/agent` starts one: from its agent file, or as a one-off when its name
 * starts with a capital letter, as an hc child of the calling agent, in a pane below its own, so a
 * person sees it work and can take it over. It carries `runLabels`, so the caller's own follower
 * shows no note for it: the report comes back as the tool's result instead. Once it has reported,
 * or stopped without a report, it is ended and its pane closes.
 *
 * Plain Node: no Pi imports.
 */
import { endChildTerminal, openChild, runningChild } from "../herdr/child.ts";
import type { Exec } from "../herdr/pane.ts";
import { type AgentDefinition, findAgent, isOneOffName, oneOffAgent } from "./agents.ts";
import { waitForReport } from "./follow.ts";
import { agentLabels, launchCommand, runLabels } from "./launch.ts";
import { type Note, noteParts } from "./reports.ts";

export interface RunRequest {
	/** An agent file's name, or a one-off agent's, a capital letter first. */
	agent: string;
	/** Its first message: what to do and what to put in its report. */
	task: string;
	/** Add write, edit and bash to its tools. */
	work?: boolean;
}

export interface RunContext {
	exec: Exec;
	/** Where agent files are, first match wins. */
	dirs: string[];
	/** The folder it works in: the caller's. */
	cwd: string;
	/** `provider/id` a one-off agent runs on: the caller's. */
	model?: string;
	/** The program the caller runs, and the environment it passes on. */
	pi: string[];
	env: Record<string, string>;
	signal?: AbortSignal;
	/** Hears that the agent started, in which terminal. */
	onStarted?: (agent: string, terminal: string) => void;
	/** Waits for the agent's note: `waitForReport` in this core by default. */
	wait?: typeof waitForReport;
}

/** The agent a request names, or throws with why there is none. */
export function requestedAgent(request: RunRequest, dirs: string[], model: string | undefined): AgentDefinition {
	if (isOneOffName(request.agent)) return oneOffAgent(request.agent, model, dirs);
	const agent = findAgent(request.agent, dirs);
	if (!agent) throw new Error(`there is no agent file called ${request.agent}; a one-off agent's name starts with a capital letter, such as Prover`);
	return agent;
}

/** Calls of `agent_run` open their panes one at a time: each places its pane from where the others are. */
let opening: Promise<unknown> = Promise.resolve();

/** Starts the agent a request names, waits for its note, then ends it. Throws when it did not start. */
export async function runAgent(request: RunRequest, context: RunContext): Promise<Note> {
	const { exec, signal, wait = waitForReport } = context;
	if (!request.task.trim()) throw new Error("the task is empty: say what the agent should do and what to put in its report");
	const agent = requestedAgent(request, context.dirs, context.model);

	const open = async () => {
		if (signal?.aborted) throw new Error("cancelled");
		const running = await runningChild(exec, agent.name, agentLabels(agent.name));
		if (!running.ok) throw new Error(`${agent.name} did not start: ${running.error}`);
		if (running.terminal) {
			throw new Error(`${agent.name} is already running beside you as ${running.terminal}; run a one-off agent under another name, such as ${agent.name[0].toUpperCase()}${agent.name.slice(1)}2`);
		}
		const launch = launchCommand(agent, request.task, context.pi, context.env, { work: request.work, run: true });
		const opened = await openChild(exec, { name: agent.name, cwd: context.cwd, argv: launch.argv, env: launch.env, labels: runLabels(agent.name), side: "down" });
		if (!opened.ok) throw new Error(`${agent.name} did not start: ${opened.error}`);
		return opened.terminal;
	};
	const turn = opening.then(open, open);
	opening = turn.catch(() => {});
	const terminal = await turn;

	try {
		context.onStarted?.(agent.name, terminal);
		return await wait(terminal, agent.name, { signal });
	} finally {
		await endChildTerminal(exec, terminal);
	}
}

/** The tool's result text for a report; a note of an agent that stopped without one is an error, so it throws. */
export function runResult(note: Note): string {
	const { agent, status, text } = noteParts(note);
	if (note.state === "stopped") {
		const { screen } = note;
		const shown = "text" in screen ? screen.text.trim() || "(the screen is empty)" : `(its screen could not be read: ${screen.error})`;
		throw new Error(`${agent} ${status} ${text}. Its screen when it stopped:\n\n${shown}`);
	}
	const head = note.state === "stuck" ? `${agent} is stuck and needs the person:` : status === "is done." ? `${agent} is done, with an empty report.` : `${agent} ${status}`;
	return text ? `${head}\n\n${text}` : head;
}
