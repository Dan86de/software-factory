/**
 * What the person typed after `/agent`.
 *
 * Plain Node: no Pi imports.
 */
import { STOP } from "./agents.ts";

/** The flag that gives an agent write, edit and bash on top of its tools. */
export const WORK = "--work";

export type Args = { stop: false; name: string; task?: string; work: boolean } | { stop: true; name?: string; work: boolean };

/**
 * `stop [name]`, or `[--work] <name> [task]`: the first word after `--work` is the agent, the rest
 * its task, kept verbatim but for the spaces around it. Undefined when nothing names an agent.
 */
export function parseArgs(raw: string): Args | undefined {
	const flag = new RegExp(`^${WORK}(?:\\s+|$)`).exec(raw.trim());
	const work = flag !== null;
	const text = raw.trim().slice(flag?.[0].length ?? 0);
	const match = /^(\S+)(?:\s+([\s\S]*))?$/.exec(text);
	if (!match) return undefined;
	const rest = match[2]?.trim() || undefined;
	if (match[1] === STOP) return { stop: true, name: rest, work };
	return { stop: false, name: match[1], task: rest, work };
}
