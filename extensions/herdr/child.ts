/**
 * A program as an hc child of this Pi's terminal, shown in a pane beside it in the Herdr app.
 *
 * - `hc run --bg` starts it in this terminal's core with this terminal as its parent, so it ends
 *   with this Pi and Herdr lists it under this Pi. `--no-notify` keeps hc from typing notes about
 *   it into this Pi.
 * - `herdr-app do terminal.keep` gives the running terminal a pane next to this Pi's pane, and focus
 *   goes back to this Pi's pane.
 *
 * - `endChild` ends it: `hc kill`, which waits until it has ended, then `hc rm`. Herdr closes the
 *   pane of a terminal that was killed.
 *
 * Programs run through the caller's `exec`, Pi's own `pi.exec`, so the Pi keeps drawing meanwhile.
 */
import { failure, hcPath, herdrAppPath, listedTerminal, parseJson, withEnv } from "./herdr.ts";
import { type Exec, exitedAtStart, OPTIONS, type SplitDirection, sleep } from "./pane.ts";

/** The window learns of a new terminal, and places a pane, a moment after it is asked. */
const HERDR_WAIT_MS = 10_000;

/** Polls `check` until it gives a value or the wait is over. */
async function waitFor<T>(check: () => Promise<T | undefined>): Promise<T | undefined> {
	for (const deadline = Date.now() + HERDR_WAIT_MS; ; await sleep(200)) {
		const value = await check();
		if (value !== undefined || Date.now() > deadline) return value;
	}
}

export interface ChildLaunch {
	/** The terminal's name, unique among the core's live terminals. */
	name: string;
	/** Folder the program starts in. */
	cwd: string;
	/** Program and arguments. */
	argv: string[];
	/** Variables for the program: hc starts it with the core's environment, not this one's. */
	env: Record<string, string>;
	/** hc labels, key to value. */
	labels?: Record<string, string>;
}

export type ChildResult = { ok: true; terminal: string; pane: string } | { ok: false; error: string };

const NO_PARENT = "not running in a Herdr app terminal (no HC_TERMINAL_ID)";

const labelArgs = (labels: Record<string, string> = {}) => Object.entries(labels).flatMap(([key, value]) => ["--label", `${key}=${value}`]);

/** The `hc run` arguments that start `launch` as a child of `parent`, in the background, with no notes to the parent. */
export function childRunArgs(launch: ChildLaunch, parent: string): string[] {
	return ["run", "--bg", "--json", "--name", launch.name, "--cwd", launch.cwd, "--parent", parent, "--no-notify", ...labelArgs(launch.labels), "--", ...withEnv(launch.argv, launch.env)];
}

/** Ends `terminal`'s program (`hc kill` waits for it, escalating past a program that ignores the hangup) and removes its record. */
async function endTerminal(exec: Exec, hc: string, terminal: string): Promise<string | undefined> {
	const kill = await exec(hc, ["kill", terminal, "--json"], OPTIONS);
	if (kill.code !== 0) return failure(kill);
	const rm = await exec(hc, ["rm", terminal, "--json"], OPTIONS);
	return rm.code === 0 ? undefined : failure(rm);
}

/** The addresses of `parent`'s children named `name` in an `hc ls --all` listing, live or finished. */
export function childrenNamed(listing: any, parent: string, name: string): string[] {
	const terminals: any[] = Array.isArray(listing?.terminals) ? listing.terminals : [];
	return terminals.filter((t) => t?.parent === parent && t?.name === name && typeof t.address === "string").map((t) => t.address);
}

export type EndResult = { ok: true; ended: string[] } | { ok: false; error: string };

/**
 * End this terminal's child called `name` that carries `labels`, as `openChild` started it, and
 * remove it, with any finished record of an earlier one, so its name is free again. `ended` lists
 * the terminals removed: none when there was no such child.
 */
export async function endChild(exec: Exec, name: string, labels: Record<string, string> = {}): Promise<EndResult> {
	const parent = process.env.HC_TERMINAL_ID;
	if (!parent) return { ok: false, error: NO_PARENT };
	const hc = hcPath();
	if (!hc) return { ok: false, error: "hc executable not found" };
	const ls = await exec(hc, ["ls", "--all", "--json", ...labelArgs(labels)], OPTIONS);
	if (ls.code !== 0) return { ok: false, error: failure(ls) };
	const ended: string[] = [];
	for (const terminal of childrenNamed(parseJson(ls.stdout), parent, name)) {
		const error = await endTerminal(exec, hc, terminal);
		if (error) return { ok: false, error: `${terminal} did not end: ${error}` };
		ended.push(terminal);
	}
	return { ok: true, ended };
}

/**
 * Start `launch` as a child of this terminal and show it, in a pane named after it, on the `place`
 * side of this terminal's pane. Focus stays in this terminal's pane. A child that exits right
 * away, or gets no pane, is ended and removed.
 */
export async function openChild(exec: Exec, launch: ChildLaunch, place: SplitDirection): Promise<ChildResult> {
	const parent = process.env.HC_TERMINAL_ID;
	if (!parent) return { ok: false, error: NO_PARENT };
	const hc = hcPath();
	if (!hc) return { ok: false, error: "hc executable not found" };
	const app = herdrAppPath();
	if (!app) return { ok: false, error: "herdr-app executable not found" };

	const listed = async (terminal: string) => {
		const ls = await exec(app, ["ls"], OPTIONS);
		return ls.code === 0 ? listedTerminal(parseJson(ls.stdout), terminal) : undefined;
	};
	const parentPane = (await listed(parent))?.pane;
	if (!parentPane) return { ok: false, error: `could not find the Herdr pane for terminal ${parent}` };

	const run = await exec(hc, childRunArgs(launch, parent), OPTIONS);
	const terminal = parseJson(run.stdout)?.address;
	if (run.code !== 0 || typeof terminal !== "string") return { ok: false, error: failure(run) };
	const end = async (error: string): Promise<ChildResult> => {
		await endTerminal(exec, hc, terminal);
		return { ok: false, error };
	};

	// terminal.keep needs the window to know the terminal, and places it beside the focused pane.
	const known = await waitFor(async () => ((await listed(parent))?.sub_agents.includes(terminal) ? true : undefined));
	if (!known) return end(`${terminal} started, but Herdr did not list it within ${HERDR_WAIT_MS / 1000}s`);
	await exec(app, ["do", "pane.focus", JSON.stringify({ pane: parentPane })], OPTIONS);
	const keep = await exec(app, ["do", "terminal.keep", JSON.stringify({ terminal, place })], OPTIONS);
	if (keep.code !== 0 || parseJson(keep.stdout)?.error) return end(`${terminal} started, but got no pane: ${failure(keep)}`);
	const pane = await waitFor(async () => (await listed(terminal))?.pane);
	// Herdr focuses the pane it placed; hand focus back.
	await exec(app, ["do", "pane.focus", JSON.stringify({ pane: parentPane })], OPTIONS);
	if (!pane) return end(`${terminal} started, but Herdr showed no pane for it within ${HERDR_WAIT_MS / 1000}s`);
	await exec(app, ["do", "pane.rename", JSON.stringify({ pane, name: launch.name })], OPTIONS);

	// A program that exits right away (a bad model, a missing binary) did not start.
	const exited = await exitedAtStart(exec, hc, terminal);
	if (exited) {
		await exec(app, ["do", "pane.close", JSON.stringify({ pane })], OPTIONS);
		await endTerminal(exec, hc, terminal);
		return { ok: false, error: `${terminal} exited right after starting (${exited})` };
	}
	return { ok: true, terminal, pane };
}
