/**
 * A program as an hc child of this Pi's terminal, shown in a pane beside it in the Herdr app.
 *
 * - `hc run --bg` starts it in this terminal's core with this terminal as its parent, so it ends
 *   with this Pi and Herdr lists it under this Pi. `--no-notify` keeps hc from typing notes about
 *   it into this Pi.
 * - `herdr-app do terminal.keep` gives the running terminal a pane next to this Pi's pane, and focus
 *   goes back to this Pi's pane.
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

/**
 * Start `launch` as a child of this terminal and show it, in a pane named after it, on the `place`
 * side of this terminal's pane. Focus stays in this terminal's pane. A child that exits right
 * away, or gets no pane, is ended and removed.
 */
export async function openChild(exec: Exec, launch: ChildLaunch, place: SplitDirection): Promise<ChildResult> {
	const parent = process.env.HC_TERMINAL_ID;
	if (!parent) return { ok: false, error: "not running in a Herdr app terminal (no HC_TERMINAL_ID)" };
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

	const labels = Object.entries(launch.labels ?? {}).flatMap(([key, value]) => ["--label", `${key}=${value}`]);
	const run = await exec(
		hc,
		["run", "--bg", "--json", "--name", launch.name, "--cwd", launch.cwd, "--parent", parent, "--no-notify", ...labels, "--", ...withEnv(launch.argv, launch.env)],
		OPTIONS,
	);
	const terminal = parseJson(run.stdout)?.address;
	if (run.code !== 0 || typeof terminal !== "string") return { ok: false, error: failure(run) };
	const end = async (error: string): Promise<ChildResult> => {
		await exec(hc, ["kill", terminal], OPTIONS);
		await exec(hc, ["rm", terminal], OPTIONS);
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
		await exec(hc, ["rm", terminal], OPTIONS);
		return { ok: false, error: `${terminal} exited right after starting (${exited})` };
	}
	return { ok: true, terminal, pane };
}
