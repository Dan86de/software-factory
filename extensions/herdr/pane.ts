/**
 * Open a new pane next to this Pi's pane in the person's Herdr and start a program in it.
 *
 * Supports both Herdr surfaces:
 * - Herdr desktop app (terminals carry HC_TERMINAL_ID): `herdr-app do pane.split`
 * - Herdr TUI (panes carry HERDR_ENV=1 and HERDR_PANE_ID): `herdr pane split` + `herdr pane run`
 *
 * In both, the new pane starts in an explicit folder with the given environment, focus stays on
 * the calling pane, and a pane whose program fails to start is closed again.
 *
 * Programs run through the caller's `exec`, Pi's own `pi.exec`, so the Pi keeps drawing meanwhile.
 */
import { randomUUID } from "node:crypto";
import { rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { detectHerdr, type ExecResult, failure, hcPath, herdrAppPath, herdrTuiPath, inFolder, parseJson } from "./herdr.ts";

export type SplitDirection = "right" | "down";

export type PaneResult = { ok: true; pane: string; surface: "app" | "tui" } | { ok: false; error: string };

/** What to start in the new pane. */
export interface PaneLaunch {
	/** Folder the pane starts in. */
	cwd: string;
	/** Program and arguments, e.g. [<abs pi>, "--session", file]. */
	argv: string[];
	/** First prompt for pi, passed after `--` as one argument. Never typed into a shell. */
	message?: string;
	/** Name shown on the new pane. */
	paneName?: string;
	/** Extra environment for the program (PATH, PI_CODING_AGENT_DIR). */
	env: Record<string, string>;
}

/** Runs a program without blocking: `pi.exec` fits. */
export type Exec = (cmd: string, args: string[], options: { timeout: number; cwd: string }) => Promise<ExecResult>;

/** Herdr commands don't need the project folder, and must still run if it was removed. */
const OPTIONS = { timeout: 15_000, cwd: homedir() };
/** Herdr itself reports a program that dies within 2s; wait a little longer before calling it started. */
const STARTUP_CHECK_MS = 2_500;

function shellQuote(value: string): string {
	return /^[A-Za-z0-9_\-./:=@%+]+$/.test(value) ? value : `'${value.replace(/'/g, `'\\''`)}'`;
}

export function formatCommand(argv: string[]): string {
	return argv.map(shellQuote).join(" ");
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Find the app pane that shows our terminal, so the split lands next to this pi, not the focused pane. */
function findAppPane(listing: any, terminal: string): string | undefined {
	const visit = (terminals: any[] | undefined): string | undefined => {
		for (const t of terminals ?? []) {
			if (t?.terminal === terminal && typeof t.pane === "string") return t.pane;
			const nested = visit(t?.sub_agents);
			if (nested) return nested;
		}
		return undefined;
	};
	for (const space of listing?.spaces ?? []) {
		for (const tab of space?.tabs ?? []) {
			const pane = visit(tab?.terminals);
			if (pane) return pane;
		}
	}
	return undefined;
}

async function splitInApp(exec: Exec, launch: PaneLaunch, direction: SplitDirection): Promise<PaneResult> {
	const app = herdrAppPath();
	if (!app) return { ok: false, error: "herdr-app executable not found" };
	const hc = hcPath();

	const terminal = process.env.HC_TERMINAL_ID!;
	const ls = await exec(app, ["ls"], OPTIONS);
	const parentPane = ls.code === 0 ? findAppPane(parseJson(ls.stdout), terminal) : undefined;
	if (!parentPane) return { ok: false, error: `could not find the Herdr pane for terminal ${terminal}` };

	const program = launch.message ? [...launch.argv, "--", launch.message] : launch.argv;
	const argv = inFolder(launch.cwd, program, launch.env);
	const split = await exec(app, ["do", "pane.split", JSON.stringify({ direction, pane: parentPane, argv })], OPTIONS);
	const created = parseJson(split.stdout);
	if (split.code !== 0 || typeof created?.pane !== "string" || created.error) {
		return { ok: false, error: failure(split) };
	}
	const pane: string = created.pane;
	const closePane = () => exec(app, ["do", "pane.close", JSON.stringify({ pane })], OPTIONS);

	if (launch.paneName) {
		await exec(app, ["do", "pane.rename", JSON.stringify({ pane, name: launch.paneName })], OPTIONS);
	}
	// The app focuses the new pane; hand focus back to Main.
	await exec(app, ["do", "pane.focus", JSON.stringify({ pane: parentPane })], OPTIONS);

	// A pi that exits right away (bad session file, missing binary) means the split did not start.
	if (hc && typeof created.terminal === "string") {
		await sleep(STARTUP_CHECK_MS);
		const info = await exec(hc, ["get", created.terminal], OPTIONS);
		const record = parseJson(info.stdout);
		if (info.code === 0 && record?.state === "finished") {
			const output = await exec(hc, ["read", created.terminal, "--lines", "5"], OPTIONS);
			await closePane();
			const tail = output.stdout.trim().split("\n").filter(Boolean).slice(-3).join(" / ");
			return { ok: false, error: `the new pane exited right after starting (exit ${record.exit_code ?? "?"})${tail ? `: ${tail}` : ""}` };
		}
	}
	return { ok: true, pane, surface: "app" };
}

async function splitInTui(exec: Exec, launch: PaneLaunch, direction: SplitDirection): Promise<PaneResult> {
	const bin = herdrTuiPath();
	if (!bin) return { ok: false, error: "herdr executable not found" };

	const envFlags = Object.entries(launch.env).flatMap(([key, value]) => ["--env", `${key}=${value}`]);
	const split = await exec(
		bin,
		["pane", "split", "--pane", process.env.HERDR_PANE_ID!, "--direction", direction, "--cwd", launch.cwd, ...envFlags, "--no-focus"],
		OPTIONS,
	);
	const pane = parseJson(split.stdout)?.result?.pane?.pane_id;
	if (split.code !== 0 || typeof pane !== "string") return { ok: false, error: failure(split) };
	const closePane = () => exec(bin, ["pane", "close", pane], OPTIONS);
	if (launch.paneName) await exec(bin, ["pane", "rename", pane, launch.paneName], OPTIONS);

	// The start line is typed into the pane's shell. A first message can be long or full of
	// quotes, so it travels through a private file that the shell reads and deletes.
	let line = `command ${formatCommand(launch.argv)}`;
	let messageFile: string | undefined;
	if (launch.message) {
		messageFile = join(tmpdir(), `pi-split-${randomUUID()}.txt`);
		writeFileSync(messageFile, launch.message, { mode: 0o600, flag: "wx" });
		const start = 'm=$(cat "$1") && rm -f "$1" && shift && exec "$@" -- "$m"';
		line = `command ${formatCommand(["/bin/sh", "-c", start, "split", messageFile, ...launch.argv])}`;
	}

	// `command` first: a leading quote can hit a shell keybinding instead of being typed.
	const run = await exec(bin, ["pane", "run", pane, line], OPTIONS);
	if (run.code !== 0) {
		if (messageFile) rmSync(messageFile, { force: true });
		await closePane();
		return { ok: false, error: `starting pi failed: ${failure(run)}` };
	}

	// `pane run` only queues the line. If the shell is back at its prompt soon after, pi did not start.
	await sleep(STARTUP_CHECK_MS);
	const info = parseJson((await exec(bin, ["pane", "process-info", "--pane", pane], OPTIONS)).stdout)?.result?.process_info;
	const shellInForeground = typeof info?.shell_pid === "number" && info.foreground_process_group_id === info.shell_pid;
	if (shellInForeground) {
		const output = await exec(bin, ["pane", "read", pane, "--source", "recent-unwrapped", "--lines", "5"], OPTIONS);
		if (messageFile) rmSync(messageFile, { force: true });
		await closePane();
		const tail = output.stdout.trim().split("\n").filter(Boolean).slice(-3).join(" / ");
		return { ok: false, error: `pi did not start in the new pane${tail ? `: ${tail}` : ""}` };
	}
	return { ok: true, pane, surface: "tui" };
}

/** Split this Pi's pane in the person's Herdr, app or TUI, and start `launch` in the new pane. */
export async function openPane(exec: Exec, launch: PaneLaunch, direction: SplitDirection): Promise<PaneResult> {
	switch (detectHerdr()) {
		case "app":
			return splitInApp(exec, launch, direction);
		case "tui":
			return splitInTui(exec, launch, direction);
		default:
			return { ok: false, error: "not running inside Herdr" };
	}
}
