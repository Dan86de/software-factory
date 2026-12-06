/**
 * The one place this package reaches Herdr and finds the Pi it runs on.
 *
 * - `hc` (herdr-core) runs terminals; `herdr-app` drives the window that shows them.
 * - A caller addresses a core through the environment it passes: the person's own core by
 *   default, or a private one, such as a lab's, by an env that names it (`HC_SESSION` and its
 *   state and config folders).
 * - `currentPiCommand` is the program this Pi is running, so a Pi started from here runs the same
 *   version, and `piEnv` is what that Pi needs from this one.
 *
 * Plain Node: no Pi imports, so the factory-lab command imports it too.
 */
import { spawnSync } from "node:child_process";
import { existsSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { basename, delimiter, dirname, join } from "node:path";

// ---------- finding programs ----------

/** The first file named `name` on PATH, else the first of `extra` that exists. */
export function findExecutable(name: string, extra: string[] = []): string | undefined {
	const fromPath = (process.env.PATH ?? "").split(delimiter).filter(Boolean).map((dir) => join(dir, name));
	return [...fromPath, ...extra].find((candidate) => {
		try {
			return statSync(candidate).isFile();
		} catch {
			return false;
		}
	});
}

export const hcPath = () => findExecutable("hc", [join(homedir(), ".local", "bin", "hc")]);

/** The person's Herdr desktop app CLI. A private window has its own binary, which its caller knows. */
export const herdrAppPath = () =>
	findExecutable("herdr-app", [join(homedir(), ".local", "bin", "herdr-app"), "/Applications/Herdr.app/Contents/MacOS/Herdr"]);

/** The Herdr TUI CLI. */
export const herdrTuiPath = () => findExecutable("herdr", ["/opt/homebrew/bin/herdr", "/usr/local/bin/herdr"]);

/** Which Herdr this process runs in: the desktop app (its terminals carry HC_TERMINAL_ID) or the TUI. */
export function detectHerdr(): "app" | "tui" | undefined {
	if (process.env.HERDR_ENV === "1" && process.env.HERDR_PANE_ID) return "tui";
	if (process.env.HC_TERMINAL_ID) return "app";
	return undefined;
}

// ---------- the Pi this one runs on ----------

/**
 * The program this pi is running, so a Pi started from here gets the same version. Looking `pi`
 * up on PATH can find a different install (e.g. a global npm pi ahead of the managed one).
 */
export function currentPiCommand(): string[] {
	const script = process.argv[1];
	// node/bun running pi's script (the managed launcher runs node_modules/.bin/pi, which has no extension).
	if (script && existsSync(script) && /^(node|nodejs|bun)(\.exe)?$/i.test(basename(process.execPath))) {
		return [process.execPath, script];
	}
	if (/^pi(\.exe)?$/i.test(basename(process.execPath))) return [process.execPath]; // single-binary build
	return [findExecutable("pi") ?? "pi"];
}

/** What a Pi started from this one needs to find its tools and this Pi's profile: hc passes no PI_CODING_AGENT_DIR on its own. */
export function piEnv(): Record<string, string> {
	const env: Record<string, string> = {};
	for (const key of ["PATH", "PI_CODING_AGENT_DIR", "PI_MANAGED_INSTALL_ROOT"]) {
		const value = process.env[key];
		if (value) env[key] = value;
	}
	return env;
}

/**
 * The base of a private core's environment: `env` without anything that names another Herdr core,
 * window or Pi session, with hc's folder on PATH. A caller adds the variables that name its own core.
 */
export function withoutHerdr(env: NodeJS.ProcessEnv = process.env): Record<string, string> {
	const kept: Record<string, string> = {};
	for (const [key, value] of Object.entries(env)) {
		if (value === undefined || key === "TMUX") continue;
		if (/^(HC_|HERDR_|XDG_(STATE|CONFIG|RUNTIME)_)/.test(key)) continue;
		// Pi's session markers belong to this conversation; the managed-install root is not a profile.
		if (key.startsWith("PI_") && key !== "PI_MANAGED_INSTALL_ROOT") continue;
		// This package's markers, such as an agent's report marker, belong to the Pi that set them.
		if (key.startsWith("FACTORY_")) continue;
		kept[key] = value;
	}
	const hc = hcPath();
	const path = kept.PATH ?? "";
	if (hc && !path.split(delimiter).includes(dirname(hc))) kept.PATH = [dirname(hc), path].filter(Boolean).join(delimiter);
	return kept;
}

// ---------- running hc and herdr-app ----------

/** What a program printed and how it exited: the shape of Pi's own `pi.exec` result. */
export interface ExecResult {
	code: number;
	stdout: string;
	stderr: string;
}

export interface RunOptions {
	timeout?: number;
	/** Herdr commands don't need a project folder, and must still run if it was removed: home by default. */
	cwd?: string;
	/** The environment, which names the core: the person's own (this process's) by default. */
	env?: NodeJS.ProcessEnv;
	/** Throw when the program fails: on by default. */
	check?: boolean;
}

/** Run a program and wait for it; returns stdout. */
export function runSync(cmd: string, args: string[], { timeout = 30_000, check = true, cwd, env }: RunOptions = {}): string {
	const result = spawnSync(cmd, args, {
		env: env ?? process.env,
		encoding: "utf8",
		timeout,
		cwd: cwd ?? homedir(),
		maxBuffer: 64 << 20,
	});
	if (check && (result.error || result.status !== 0)) {
		const why = (result.error?.message || result.stderr || result.stdout || `exit ${result.status}`).trim();
		throw new Error(`${basename(cmd)} ${args.slice(0, 2).join(" ")}: ${why.slice(0, 500)}`);
	}
	return result.stdout ?? "";
}

/** `hc` in the core the options' env names. */
export const hcSync = (args: string[], options?: RunOptions) => runSync(hcPath() ?? "hc", args, options);

/** hc and herdr-app print one JSON document, or JSON lines (a receipt, then the result): take the last. */
export function parseJson(text: string): any {
	const trimmed = text.trim();
	try {
		return JSON.parse(trimmed);
	} catch {
		try {
			return JSON.parse(trimmed.split("\n").filter(Boolean).at(-1) ?? "");
		} catch {
			return undefined;
		}
	}
}

/** The error a failed hc or herdr-app call printed, as one line. */
export function failure(result: ExecResult): string {
	const output = parseJson(result.stdout) ?? parseJson(result.stderr);
	const message = output?.error?.message ?? output?.error;
	return typeof message === "string" ? message : result.stderr.trim() || result.stdout.trim() || `exit ${result.code}`;
}

/** `terminal`'s entry in a `herdr-app ls` listing, when it has a pane: its `pane` and the `sub_agents` under it. */
export function listedTerminal(listing: any, terminal: string): { pane: string; sub_agents: string[] } | undefined {
	for (const space of listing?.spaces ?? []) {
		for (const tab of space?.tabs ?? []) {
			for (const t of tab?.terminals ?? []) {
				if (t?.terminal === terminal && typeof t.pane === "string") {
					return { pane: t.pane, sub_agents: Array.isArray(t.sub_agents) ? t.sub_agents : [] };
				}
			}
		}
	}
	return undefined;
}

/** The pane that shows `terminal`, so a split lands next to it, not next to the focused pane. */
export const findAppPane = (listing: any, terminal: string): string | undefined => listedTerminal(listing, terminal)?.pane;

/** `program` started through `env` with `env`'s variables added; the program itself when there are none. */
export function withEnv(program: string[], env: Record<string, string> = {}): string[] {
	const pairs = Object.entries(env).map(([key, value]) => `${key}=${value}`);
	return pairs.length ? ["/usr/bin/env", ...pairs, ...program] : program;
}

/**
 * An argv that starts `program` in `cwd` with `env` added, for `pane.split`, which has no folder
 * argument. The folder and the variables go in as arguments to a tiny shell, never as shell source.
 */
export function inFolder(cwd: string, program: string[], env: Record<string, string> = {}): string[] {
	return ["/bin/sh", "-c", 'cd "$1" && shift && exec "$@"', "herdr", cwd, ...withEnv(program, env)];
}
