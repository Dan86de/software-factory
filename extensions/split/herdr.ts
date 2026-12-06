/**
 * Open a new pane next to the current one in Herdr and start pi in it.
 *
 * Supports both Herdr surfaces:
 * - Herdr desktop app (terminals carry HC_TERMINAL_ID): `herdr-app do pane.split`
 * - Herdr TUI (panes carry HERDR_ENV=1 and HERDR_PANE_ID): `herdr pane split` + `herdr pane run`
 *
 * In both, the new pane starts in an explicit folder with this pi's PATH, focus stays on
 * the calling pane, and a pane whose pi fails to start is closed again.
 */
import { randomUUID } from "node:crypto";
import { existsSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

export type SplitDirection = "right" | "down";

export type HerdrResult = { ok: true; pane: string; surface: "app" | "tui" } | { ok: false; error: string };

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

const HERDR_TIMEOUT_MS = 15_000;
/** Herdr itself reports a program that dies within 2s; wait a little longer before calling it started. */
const STARTUP_CHECK_MS = 2_500;
/** Herdr commands don't need the project folder, and must still run if it was removed. */
const EXEC_OPTIONS = { timeout: HERDR_TIMEOUT_MS, cwd: homedir() };

export function findExecutable(name: string, extraCandidates: string[] = []): string | undefined {
	const fromPath = (process.env.PATH ?? "")
		.split(delimiter)
		.filter(Boolean)
		.map((dir) => join(dir, name));
	return [...fromPath, ...extraCandidates].find((candidate) => existsSync(candidate));
}

function shellQuote(value: string): string {
	return /^[A-Za-z0-9_\-./:=@%+]+$/.test(value) ? value : `'${value.replace(/'/g, `'\\''`)}'`;
}

export function formatCommand(argv: string[]): string {
	return argv.map(shellQuote).join(" ");
}

function parseJson(text: string): any {
	try {
		return JSON.parse(text);
	} catch {
		return undefined;
	}
}

function failure(result: { code: number; stdout: string; stderr: string }): string {
	const output = parseJson(result.stdout) ?? parseJson(result.stderr);
	const message = output?.error?.message ?? output?.error;
	return typeof message === "string" ? message : result.stderr.trim() || result.stdout.trim() || `exit ${result.code}`;
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export function detectHerdr(): "app" | "tui" | undefined {
	if (process.env.HERDR_ENV === "1" && process.env.HERDR_PANE_ID) return "tui";
	if (process.env.HC_TERMINAL_ID) return "app";
	return undefined;
}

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

async function splitInApp(pi: ExtensionAPI, launch: PaneLaunch, direction: SplitDirection): Promise<HerdrResult> {
	const app = findExecutable("herdr-app", [
		join(homedir(), ".local", "bin", "herdr-app"),
		"/Applications/Herdr.app/Contents/MacOS/Herdr",
	]);
	if (!app) return { ok: false, error: "herdr-app executable not found" };
	const hc = findExecutable("hc", [join(homedir(), ".local", "bin", "hc")]);

	const terminal = process.env.HC_TERMINAL_ID!;
	const ls = await pi.exec(app, ["ls"], EXEC_OPTIONS);
	const parentPane = ls.code === 0 ? findAppPane(parseJson(ls.stdout), terminal) : undefined;
	if (!parentPane) return { ok: false, error: `could not find the Herdr pane for terminal ${terminal}` };

	// pane.split has no folder argument, so cd in a tiny shell. Paths go in as arguments, never as shell source.
	const envPairs = Object.entries(launch.env).map(([key, value]) => `${key}=${value}`);
	const program = launch.message ? [...launch.argv, "--", launch.message] : launch.argv;
	const argv = ["/bin/sh", "-c", 'cd "$1" && shift && exec "$@"', "split", launch.cwd, "/usr/bin/env", ...envPairs, ...program];
	const split = await pi.exec(app, ["do", "pane.split", JSON.stringify({ direction, pane: parentPane, argv })], EXEC_OPTIONS);
	const created = parseJson(split.stdout);
	if (split.code !== 0 || typeof created?.pane !== "string" || created.error) {
		return { ok: false, error: failure(split) };
	}
	const pane: string = created.pane;
	const closePane = () => pi.exec(app, ["do", "pane.close", JSON.stringify({ pane })], EXEC_OPTIONS);

	if (launch.paneName) {
		await pi.exec(app, ["do", "pane.rename", JSON.stringify({ pane, name: launch.paneName })], EXEC_OPTIONS);
	}
	// The app focuses the new pane; hand focus back to Main.
	await pi.exec(app, ["do", "pane.focus", JSON.stringify({ pane: parentPane })], EXEC_OPTIONS);

	// A pi that exits right away (bad session file, missing binary) means the split did not start.
	if (hc && typeof created.terminal === "string") {
		await sleep(STARTUP_CHECK_MS);
		const info = await pi.exec(hc, ["get", created.terminal], EXEC_OPTIONS);
		const record = parseJson(info.stdout);
		if (info.code === 0 && record?.state === "finished") {
			const output = await pi.exec(hc, ["read", created.terminal, "--lines", "5"], EXEC_OPTIONS);
			await closePane();
			const tail = output.stdout.trim().split("\n").filter(Boolean).slice(-3).join(" / ");
			return { ok: false, error: `the new pane exited right after starting (exit ${record.exit_code ?? "?"})${tail ? `: ${tail}` : ""}` };
		}
	}
	return { ok: true, pane, surface: "app" };
}

async function splitInTui(pi: ExtensionAPI, launch: PaneLaunch, direction: SplitDirection): Promise<HerdrResult> {
	const bin = findExecutable("herdr", ["/opt/homebrew/bin/herdr", "/usr/local/bin/herdr"]);
	if (!bin) return { ok: false, error: "herdr executable not found" };

	const envFlags = Object.entries(launch.env).flatMap(([key, value]) => ["--env", `${key}=${value}`]);
	const split = await pi.exec(
		bin,
		["pane", "split", "--pane", process.env.HERDR_PANE_ID!, "--direction", direction, "--cwd", launch.cwd, ...envFlags, "--no-focus"],
		EXEC_OPTIONS,
	);
	const pane = parseJson(split.stdout)?.result?.pane?.pane_id;
	if (split.code !== 0 || typeof pane !== "string") return { ok: false, error: failure(split) };
	const closePane = () => pi.exec(bin, ["pane", "close", pane], EXEC_OPTIONS);
	if (launch.paneName) await pi.exec(bin, ["pane", "rename", pane, launch.paneName], EXEC_OPTIONS);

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
	const run = await pi.exec(bin, ["pane", "run", pane, line], EXEC_OPTIONS);
	if (run.code !== 0) {
		if (messageFile) rmSync(messageFile, { force: true });
		await closePane();
		return { ok: false, error: `starting pi failed: ${failure(run)}` };
	}

	// `pane run` only queues the line. If the shell is back at its prompt soon after, pi did not start.
	await sleep(STARTUP_CHECK_MS);
	const info = parseJson((await pi.exec(bin, ["pane", "process-info", "--pane", pane], EXEC_OPTIONS)).stdout)
		?.result?.process_info;
	const shellInForeground =
		typeof info?.shell_pid === "number" && info.foreground_process_group_id === info.shell_pid;
	if (shellInForeground) {
		const output = await pi.exec(bin, ["pane", "read", pane, "--source", "recent-unwrapped", "--lines", "5"], EXEC_OPTIONS);
		if (messageFile) rmSync(messageFile, { force: true });
		await closePane();
		const tail = output.stdout.trim().split("\n").filter(Boolean).slice(-3).join(" / ");
		return { ok: false, error: `pi did not start in the new pane${tail ? `: ${tail}` : ""}` };
	}
	return { ok: true, pane, surface: "tui" };
}

export async function openPane(pi: ExtensionAPI, launch: PaneLaunch, direction: SplitDirection): Promise<HerdrResult> {
	switch (detectHerdr()) {
		case "app":
			return splitInApp(pi, launch, direction);
		case "tui":
			return splitInTui(pi, launch, direction);
		default:
			return { ok: false, error: "not running inside Herdr" };
	}
}
