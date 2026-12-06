/**
 * Agent files: `<dir>/<name>/agent.md`, Markdown whose front matter says how Pi starts the agent
 * and whose body is its job.
 *
 * ```markdown
 * ---
 * name: reviewer
 * description: Reviews a change against the repo's standards in a context that did not write it.
 * model: claude-bridge/claude-opus-5-5
 * thinking: high
 * tools: read, grep, find, ls, bash
 * ---
 *
 * Run the review-change skill on the diff you are given.
 * ```
 *
 * Plain Node: no Pi imports, so the lab's driver can be started from a file too.
 */
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

/** The agents this package ships, each in `agents/<name>/agent.md`. */
export const BUILT_IN_AGENTS = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "agents");

export const THINKING_LEVELS = ["off", "minimal", "low", "medium", "high", "xhigh", "max"] as const;
export type ThinkingLevel = (typeof THINKING_LEVELS)[number];

/** What an agent file says. */
export interface AgentDefinition {
	name: string;
	description: string;
	/** `provider/id`; none runs the agent on Pi's default model. */
	model?: string;
	thinking?: ThinkingLevel;
	/** Pi's tool names; none gives the agent Pi's default tools. */
	tools?: string[];
	/** The body: what the agent is for, appended to its system prompt. */
	job: string;
	/** The file it was read from. */
	source: string;
}

/** An agent's name is also its hc terminal name, so it follows hc's rule for names. */
const NAME = /^[a-z0-9_-]{1,32}$/;
/** `/agent stop <name>` ends an agent, so no agent can be called `stop`. */
export const STOP = "stop";
const KEYS = new Set(["name", "description", "model", "thinking", "tools"]);

/** Reads one agent file's text. Throws with the file and the reason when it is not an agent file. */
export function parseAgentFile(text: string, source: string): AgentDefinition {
	const match = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)([\s\S]*)$/.exec(text);
	if (!match) throw new Error(`${source} has no front matter between --- lines`);
	const fields: Record<string, string> = {};
	for (const line of match[1].split(/\r?\n/)) {
		if (!line.trim() || line.trimStart().startsWith("#")) continue;
		const pair = /^([A-Za-z_-]+):\s*(.*)$/.exec(line);
		if (!pair) throw new Error(`${source}: "${line.trim()}" is not a "key: value" line`);
		const [, key, value] = pair;
		if (!KEYS.has(key)) throw new Error(`${source}: unknown key "${key}" (known: ${[...KEYS].join(", ")})`);
		if (key in fields) throw new Error(`${source}: "${key}" is set twice`);
		fields[key] = value.trim();
	}

	const name = fields.name ?? "";
	if (!NAME.test(name)) throw new Error(`${source}: name "${name}" must be 1-32 of a-z 0-9 - _`);
	if (name === STOP) throw new Error(`${source}: name "${STOP}" is taken by /agent ${STOP}`);
	const description = fields.description ?? "";
	if (!description) throw new Error(`${source}: description is missing`);
	const model = fields.model || undefined;
	if (model && !/^[^/\s]+\/\S+$/.test(model)) throw new Error(`${source}: model "${model}" must be provider/id`);
	const thinking = fields.thinking || undefined;
	if (thinking && !(THINKING_LEVELS as readonly string[]).includes(thinking)) {
		throw new Error(`${source}: thinking "${thinking}" must be one of ${THINKING_LEVELS.join(", ")}`);
	}
	const tools = fields.tools
		?.split(",")
		.map((tool) => tool.trim())
		.filter(Boolean);
	if (fields.tools !== undefined && !tools?.length) throw new Error(`${source}: tools is empty`);
	const job = match[2].trim();
	if (!job) throw new Error(`${source}: the body, the agent's job, is empty`);

	return { name, description, model, thinking: thinking as ThinkingLevel | undefined, tools, job, source };
}

/** The tools a one-off agent gets: Pi's tools that read the project and change nothing. */
export const READ_ONLY_TOOLS = ["read", "grep", "find", "ls"];

/** What `/agent --work` adds to an agent's tools. */
export const WORK_TOOLS = ["write", "edit", "bash"];

/** Whether `typed`, the first word after `/agent`, names a one-off agent rather than an agent file: a capital letter first, which no agent file's name has. */
export const isOneOffName = (typed: string) => /^[A-Z]/.test(typed);

/** The agent's name, as its hc terminal and `/agent stop` know it, for what was typed after `/agent`: a one-off's in lower case. */
export const agentName = (typed: string) => (isOneOffName(typed) ? typed.toLowerCase() : typed);

/**
 * The agent `/agent <Name> <job>` starts with no agent file: called `agentName(typed)`, on `model`
 * (Main's), with read-only tools. Its job only says what it is: the typed job is its first task,
 * so a job that starts with `/skill:<name>` runs that skill.
 * Throws with the reason when `typed` cannot be an agent's name, or is the name of an agent file in `dirs`.
 */
export function oneOffAgent(typed: string, model: string | undefined, dirs: string[]): AgentDefinition {
	const name = agentName(typed);
	if (!isOneOffName(typed) || !NAME.test(name)) throw new Error(`a one-off agent's name, "${typed}", must be a capital letter, then up to 31 of a-z A-Z 0-9 - _`);
	if (name === STOP) throw new Error(`"${typed}" is taken by /agent ${STOP}`);
	const file = dirs.map((dir) => join(dir, name, "agent.md")).find((path) => existsSync(path));
	if (file) throw new Error(`"${typed}" would take the name of the agent file ${file}: start that agent with /agent ${name}, or give the one-off another name`);
	return {
		name,
		description: `One-off agent ${typed}`,
		model,
		tools: READ_ONLY_TOOLS,
		job: `You are ${name}, an agent the person started from their own Pi with a one-off job: your first message is that job. You work in the same project as that Pi.`,
		source: "/agent",
	};
}

/** The agent called `name` in the first of `dirs` that has it, or undefined. Throws on a broken file. */
export function findAgent(name: string, dirs: string[]): AgentDefinition | undefined {
	if (!NAME.test(name)) return undefined;
	for (const dir of dirs) {
		const file = join(dir, name, "agent.md");
		if (!existsSync(file)) continue;
		const agent = parseAgentFile(readFileSync(file, "utf8"), file);
		if (agent.name !== name) throw new Error(`${file}: name "${agent.name}" does not match its folder "${name}"`);
		return agent;
	}
	return undefined;
}
