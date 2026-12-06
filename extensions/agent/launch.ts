/**
 * The launcher's pure part: an agent definition and a task in, the `pi` command that runs it out.
 *
 * The agent is an interactive Pi on the definition's model, thinking level and tools, with its job
 * appended to its system prompt and the task as Pi's positional message, so a task that starts
 * with `/skill:<name>` expands the skill. The report marker tells this package's extension, loaded
 * in the agent's Pi, that it was started as an agent.
 *
 * Plain Node: no Pi imports.
 */
import { type AgentDefinition, WORK_TOOLS } from "./agents.ts";

/**
 * Set to the agent's name in every Pi the launcher starts: it marks the Pis that are agents, the
 * only ones to get `agent_report`. The agent's Pi removes it from its own environment once read,
 * so no program it starts, another Pi or a lab, inherits it.
 */
export const REPORT_ENV = "FACTORY_AGENT";

/** The tool an agent leaves its report with. */
export const REPORT_TOOL = "agent_report";

/** The line the launcher adds to every job, so the agent knows how its work gets back to Main. */
export const REPORT_LINE = `When you are done, or stuck and need the person, call ${REPORT_TOOL} once with state "done" or "stuck" and a short text saying what you found or what you need; that is how your work reaches the Pi that started you.`;

/** The hc label every agent's terminal carries, its value the agent's name. */
export const AGENT_LABEL = "factory.agent";

/** The hc labels on every agent's terminal, so `/agent stop` ends agents only and Main hears only its agents' reports. */
export const agentLabels = (name: string): Record<string, string> => ({ [AGENT_LABEL]: name });

export interface Launch {
	/** The program and its arguments, the current Pi's full path first. */
	argv: string[];
	/** Variables the agent's Pi needs on top of what its terminal has. */
	env: Record<string, string>;
}

/** The job as the agent's Pi gets it: the file's body, then the report line. */
export function agentJob(agent: AgentDefinition): string {
	return `${agent.job}\n\n${REPORT_LINE}`;
}

/**
 * The command that starts `agent` on `task`.
 * `pi` is the program this Pi runs (`currentPiCommand()`), `env` what it passes on (`piEnv()`).
 * `work` adds write, edit and bash to the agent's tools; an agent with Pi's default tools has them already.
 */
export function launchCommand(
	agent: AgentDefinition,
	task: string | undefined,
	pi: string[],
	env: Record<string, string>,
	{ work = false, report = true, args = [] }: LaunchOptions = {},
): Launch {
	const argv = [...pi, "--name", agent.name];
	if (agent.model) argv.push("--model", agent.model);
	if (agent.thinking) argv.push("--thinking", agent.thinking);
	// An allowlist turns off every tool it does not name, extension tools too: keep the report tool.
	if (agent.tools) argv.push("--tools", [...new Set([...agent.tools, ...(work ? WORK_TOOLS : []), ...(report ? [REPORT_TOOL] : [])])].join(","));
	argv.push("--append-system-prompt", report ? agentJob(agent) : agent.job, ...args);
	const message = task?.trim();
	// Pi takes a positional that starts with @ as a file to attach, not as a message: a task that
	// mentions a file first goes in with a space before it, as the agent reads it all the same.
	if (message) argv.push("--", message.startsWith("@") ? ` ${message}` : message);
	return { argv, env: report ? { ...env, [REPORT_ENV]: agent.name } : { ...env } };
}

export interface LaunchOptions {
	/** Add write, edit and bash to the agent's tools. */
	work?: boolean;
	/**
	 * Whether the agent reports with `agent_report`, as every agent `/agent` starts does. Off for an
	 * agent that reports through a tool of its own, such as the lab's driver with `lab_report`: it
	 * gets no report marker, no report line in its job and no `agent_report` in its tools.
	 */
	report?: boolean;
	/** More Pi options, such as the extensions to load, before the task. */
	args?: string[];
}
