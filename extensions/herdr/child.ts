/**
 * A program as an hc child of this Pi's terminal, shown in a pane beside it in the Herdr app.
 *
 * - `hc run --bg` starts it in this terminal's core with this terminal as its parent, so it ends
 *   with this Pi and Herdr lists it under this Pi. `--no-notify` keeps hc from typing notes about
 *   it into this Pi.
 * - `herdr-app do terminal.keep` gives the running terminal a pane to the right of this Pi's pane,
 *   or, when another child of this Pi already has a pane, below the newest such pane, so this Pi
 *   keeps its width. Focus goes back to this Pi's pane.
 * - `runningChild` finds a live child by name, and `sendToChild` gives it more work: `hc send`
 *   pastes the text and presses Enter, as a person typing in its pane would.
 *
 * - `endChild` ends it: `hc kill`, which waits until it has ended, then `hc rm`. Herdr closes the
 *   pane of a terminal that was killed. `killLabelledChildren` ends every live child with a label, as a
 *   Pi that quits ends its agents when the terminal it ran in stays.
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
	/** The terminal's name; when another live terminal of the core holds it, the child runs as `parentalName(name, parent)`. */
	name: string;
	/** Folder the program starts in. */
	cwd: string;
	/** Program and arguments. */
	argv: string[];
	/** Variables for the program: hc starts it with the core's environment, not this one's. */
	env: Record<string, string>;
	/** hc labels, key to value. */
	labels?: Record<string, string>;
	/**
	 * Where the first child's pane goes beside this terminal's pane: `right` by default, `down` for an
	 * agent's own helpers, which keep to the agent's column. Later children go below the newest one.
	 */
	side?: SplitDirection;
}

export type ChildResult = { ok: true; terminal: string; pane: string } | { ok: false; error: string };

const NO_PARENT = "not running in a Herdr app terminal (no HC_TERMINAL_ID)";

const labelArgs = (labels: Record<string, string> = {}) => Object.entries(labels).flatMap(([key, value]) => ["--label", `${key}=${value}`]);

/** The `hc run` arguments that start `launch` in the background under `owner` (`--parent <t>` or `--no-parent`), with no notes to a parent. */
const runArgs = (launch: ChildLaunch, owner: string[]) => ["run", "--bg", "--json", "--name", launch.name, "--cwd", launch.cwd, ...owner, "--no-notify", ...labelArgs(launch.labels), "--", ...withEnv(launch.argv, launch.env)];

/** The `hc run` arguments that start `launch` as a child of `parent`, in the background, with no notes to the parent. */
export const childRunArgs = (launch: ChildLaunch, parent: string): string[] => runArgs(launch, ["--parent", parent]);

/**
 * The `hc run` arguments that start `launch` in the background as a terminal of its own, with no
 * parent, even when they run in a terminal: it ends only when it is ended, and gets no pane.
 */
export const detachedRunArgs = (launch: ChildLaunch): string[] => runArgs(launch, ["--no-parent"]);

/** Ends `terminal`'s program (`hc kill` waits for it, escalating past a program that ignores the hangup) and removes its record. */
async function endTerminal(exec: Exec, hc: string, terminal: string): Promise<string | undefined> {
	const kill = await exec(hc, ["kill", terminal, "--json"], OPTIONS);
	if (kill.code !== 0) return failure(kill);
	const rm = await exec(hc, ["rm", terminal, "--json"], OPTIONS);
	return rm.code === 0 ? undefined : failure(rm);
}

/**
 * The name `parent`'s child called `name` runs under when another terminal of the core already
 * holds `name`: hc names are unique in a core, and two Pis may each start a child of one name.
 */
export const parentalName = (name: string, parent: string) => `${name.slice(0, 31 - parent.length)}-${parent}`;

/** The addresses of `parent`'s children named `name`, or `parentalName(name, parent)`, in an `hc ls` listing: live ones, and finished ones too with `--all`. */
export function childrenNamed(listing: any, parent: string, name: string): string[] {
	const terminals: any[] = Array.isArray(listing?.terminals) ? listing.terminals : [];
	const names = [name, parentalName(name, parent)];
	return terminals.filter((t) => t?.parent === parent && names.includes(t?.name) && typeof t.address === "string").map((t) => t.address);
}

/** This terminal's live children that carry the label `key`, with any value. */
async function liveChildrenLabelled(exec: Exec, hc: string, parent: string, key: string): Promise<string[]> {
	const ls = await exec(hc, ["ls", "--json"], OPTIONS);
	const terminals: any[] = ls.code === 0 ? (parseJson(ls.stdout)?.terminals ?? []) : [];
	const labelled: string[] = [];
	for (const t of terminals) {
		if (t?.parent !== parent || typeof t.address !== "string") continue;
		// hc ls lists no labels: read each child's.
		const get = await exec(hc, ["get", t.address, "--json"], OPTIONS);
		const labels = get.code === 0 ? parseJson(get.stdout)?.labels : undefined;
		if (labels && typeof labels === "object" && key in labels) labelled.push(t.address);
	}
	return labelled;
}

/**
 * Ends every live child of this terminal that carries the label `key`, as hc ends them when this
 * terminal ends: a Pi that quits ends the agents it started while the terminal it ran in stays.
 * Their records stay, as after any end that was not `/agent stop`. Returns the terminals that did not end.
 */
export async function killLabelledChildren(exec: Exec, key: string): Promise<string[]> {
	const parent = process.env.HC_TERMINAL_ID;
	const hc = hcPath();
	if (!parent || !hc) return [];
	const failed: string[] = [];
	for (const terminal of await liveChildrenLabelled(exec, hc, parent, key)) {
		const kill = await exec(hc, ["kill", terminal, "--json"], OPTIONS);
		if (kill.code !== 0) failed.push(terminal);
	}
	return failed;
}

/** This terminal's children called `name` that carry `labels`: live ones, and finished ones too with `all`. */
async function listChildren(
	exec: Exec,
	name: string,
	labels: Record<string, string>,
	all: boolean,
): Promise<{ ok: true; hc: string; terminals: string[] } | { ok: false; error: string }> {
	const parent = process.env.HC_TERMINAL_ID;
	if (!parent) return { ok: false, error: NO_PARENT };
	const hc = hcPath();
	if (!hc) return { ok: false, error: "hc executable not found" };
	const ls = await exec(hc, ["ls", ...(all ? ["--all"] : []), "--json", ...labelArgs(labels)], OPTIONS);
	if (ls.code !== 0) return { ok: false, error: failure(ls) };
	return { ok: true, hc, terminals: childrenNamed(parseJson(ls.stdout), parent, name) };
}

export type RunningResult = { ok: true; terminal?: string } | { ok: false; error: string };

/** This terminal's live child called `name` that carries `labels`, as `openChild` started it: none when there is no such child. */
export async function runningChild(exec: Exec, name: string, labels: Record<string, string> = {}): Promise<RunningResult> {
	const children = await listChildren(exec, name, labels, false);
	return children.ok ? { ok: true, terminal: children.terminals[0] } : children;
}

/** A person may be typing in the child's pane: `hc send` waits for their draft first. */
const SEND_MS = 120_000;

export type SendResult = { ok: true } | { ok: false; error: string };

/**
 * Pastes `text` into the live `terminal` and presses Enter, after any draft a person is typing
 * there. A program that is blocked on a question gets nothing.
 */
export async function sendToChild(exec: Exec, terminal: string, text: string): Promise<SendResult> {
	const hc = hcPath();
	if (!hc) return { ok: false, error: "hc executable not found" };
	const send = await exec(hc, ["send", terminal, text, "--json"], { ...OPTIONS, timeout: SEND_MS });
	return send.code === 0 ? { ok: true } : { ok: false, error: failure(send) };
}

/** Ends the child `terminal` and removes it, which closes its pane; the error when it did not end. */
export async function endChildTerminal(exec: Exec, terminal: string): Promise<string | undefined> {
	const hc = hcPath();
	return hc ? endTerminal(exec, hc, terminal) : "hc executable not found";
}

export type EndResult = { ok: true; ended: string[] } | { ok: false; error: string };

/**
 * End this terminal's child called `name` that carries `labels`, as `openChild` started it, and
 * remove it, with any finished record of an earlier one, so its name is free again. `ended` lists
 * the terminals removed: none when there was no such child.
 */
export async function endChild(exec: Exec, name: string, labels: Record<string, string> = {}): Promise<EndResult> {
	const children = await listChildren(exec, name, labels, true);
	if (!children.ok) return children;
	const ended: string[] = [];
	for (const terminal of children.terminals) {
		const error = await endTerminal(exec, children.hc, terminal);
		if (error) return { ok: false, error: `${terminal} did not end: ${error}` };
		ended.push(terminal);
	}
	return { ok: true, ended };
}

/** Where a new child's pane goes: `right` of `pane`, or `down` below it. */
export interface ChildPlace {
	pane: string;
	side: SplitDirection;
}

/** A terminal's number in its core: hc numbers terminals in the order they start. */
const terminalNumber = (address: string) => Number(/t(\d+)$/.exec(address)?.[1] ?? -1);

/**
 * Where `parent`'s next child goes in a `herdr-app ls` listing: below the pane of its newest child
 * that has one, so the children stack in one column and `parent` keeps its width, else on `side`
 * of `parent`'s own pane. Undefined when `parent` has no pane. `except` is a child to leave out,
 * the one being placed.
 */
export function childPlace(listing: any, parent: string, except?: string, side: SplitDirection = "right"): ChildPlace | undefined {
	const own = listedTerminal(listing, parent);
	if (!own) return undefined;
	const shown = own.sub_agents
		.filter((child) => child !== except)
		.map((child) => ({ child, pane: listedTerminal(listing, child)?.pane }))
		.filter((entry): entry is { child: string; pane: string } => entry.pane !== undefined)
		.sort((a, b) => terminalNumber(b.child) - terminalNumber(a.child));
	return shown.length ? { pane: shown[0].pane, side: "down" } : { pane: own.pane, side };
}

/**
 * Start `launch` as a child of this terminal and show it, in a pane named after it, as `childPlace`
 * says: to the right of this terminal's pane, or below its newest child's pane. Focus stays in
 * this terminal's pane. A child that exits right away, or gets no pane, is ended and removed.
 */
export async function openChild(exec: Exec, launch: ChildLaunch): Promise<ChildResult> {
	const parent = process.env.HC_TERMINAL_ID;
	if (!parent) return { ok: false, error: NO_PARENT };
	const hc = hcPath();
	if (!hc) return { ok: false, error: "hc executable not found" };
	const app = herdrAppPath();
	if (!app) return { ok: false, error: "herdr-app executable not found" };

	const listing = async () => {
		const ls = await exec(app, ["ls"], OPTIONS);
		return ls.code === 0 ? parseJson(ls.stdout) : undefined;
	};
	const listed = async (terminal: string) => listedTerminal(await listing(), terminal);
	const parentPane = (await listed(parent))?.pane;
	if (!parentPane) return { ok: false, error: `could not find the Herdr pane for terminal ${parent}` };

	let run = await exec(hc, childRunArgs(launch, parent), OPTIONS);
	// Another Pi's child holds the name: run this one under a name of its own parent's.
	if (run.code !== 0 && parseJson(run.stderr)?.error?.kind === "name_taken") {
		run = await exec(hc, childRunArgs({ ...launch, name: parentalName(launch.name, parent) }, parent), OPTIONS);
	}
	const terminal = parseJson(run.stdout)?.address;
	if (run.code !== 0 || typeof terminal !== "string") return { ok: false, error: failure(run) };
	const end = async (error: string): Promise<ChildResult> => {
		await endTerminal(exec, hc, terminal);
		return { ok: false, error };
	};

	// terminal.keep needs the window to know the terminal, and places it beside the focused pane.
	const place = await waitFor(async () => {
		const now = await listing();
		return listedTerminal(now, parent)?.sub_agents.includes(terminal) ? childPlace(now, parent, terminal, launch.side) : undefined;
	});
	if (!place) return end(`${terminal} started, but Herdr did not list it within ${HERDR_WAIT_MS / 1000}s`);
	await exec(app, ["do", "pane.focus", JSON.stringify({ pane: place.pane })], OPTIONS);
	const keep = await exec(app, ["do", "terminal.keep", JSON.stringify({ terminal, place: place.side })], OPTIONS);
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
