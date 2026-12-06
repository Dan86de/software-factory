/**
 * A private headless hc core for tests: its own `HC_SESSION`, state and config folders, and no
 * Herdr window. Nothing here reaches the person's own core or window: `env` drops every variable that
 * names another core, window or Pi session, and names a window folder no window runs in, so a
 * `herdr-app` call fails instead of reaching the person's window.
 */
import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { hcPath, parseJson, withoutHerdr } from "../extensions/herdr/herdr.ts";

export interface HcCore {
	/** The core's environment: a program started with it reaches this core only. */
	env: NodeJS.ProcessEnv;
	/** `hc <command> --json <rest>` in this core (`--json` once, before any `--`), its output parsed. Throws when hc fails, unless `check` is false. */
	hc(args: string[], check?: boolean): any;
	/** Stops the core and removes its folders. */
	stop(): void;
}

/** Starts a core, with `notes = false` as the lab's core has, and `extra` in its environment. Throws when hc is not installed. */
export function startCore(extra: Record<string, string> = {}): HcCore {
	const hc = hcPath();
	if (!hc) throw new Error("hc not found: the tests that need a private hc core need hc on PATH or in ~/.local/bin");
	// The core's socket lives in its state folder, and a socket path must stay short: /tmp, not $TMPDIR.
	const dir = mkdtempSync("/tmp/sf-core-");
	const session = `sf-test-${randomBytes(3).toString("hex")}`;
	mkdirSync(join(dir, "config", "herdr-core"), { recursive: true });
	writeFileSync(join(dir, "config", "herdr-core", "config.toml"), "notes = false\n");

	const env: NodeJS.ProcessEnv = { ...withoutHerdr(), HC_SESSION: session, XDG_STATE_HOME: join(dir, "state"), XDG_CONFIG_HOME: join(dir, "config"), HERDR_APP_HOME: join(dir, "app"), ...extra };

	const run = (args: string[], check = true) => {
		const options = args.includes("--") ? args.slice(0, args.indexOf("--")) : args;
		const json = options.includes("--json") ? [] : ["--json"];
		const result = spawnSync(hc, [args[0], ...json, ...args.slice(1)], { env, encoding: "utf8", timeout: 30_000 });
		if (check && result.status !== 0) throw new Error(`hc ${args.join(" ")}: ${(result.error?.message ?? result.stderr) || result.stdout}`);
		// hc prints a failure's JSON on stderr.
		return parseJson(result.stdout) ?? parseJson(result.stderr);
	};
	run(["server", "start"]);
	return {
		env,
		hc: run,
		stop() {
			run(["server", "stop"], false);
			rmSync(dir, { recursive: true, force: true });
		},
	};
}
