/**
 * One verify run, start to finish: open a lab, let the lab agent drive it through the checks,
 * write the evidence into the project, then stop the lab.
 *
 * Used by /lab in Pi and by the factory-lab command. Pure Node: no Pi imports, so the command
 * runs it without Pi loaded.
 *
 * The run folder is <project>/.scratch/verify/<run>/:
 * - evidence.md   the verdict, one section per check, and every action with the screens after it
 * - shot-<n>.png  the screenshots the lab agent took
 * - transcript.log  the lab agent's screen, then the lab's log of every action
 *
 * The lab agent is the package's built-in `driver` agent, started through the agent launcher as an
 * interactive Pi in a terminal of the lab's own core, with no parent and no pane: it never reaches
 * the person's Herdr, works from a shell outside Herdr, and the lab, which lists only terminals
 * with a pane, never shows it to itself.
 */
import { spawnSync } from "node:child_process";
import { appendFileSync, copyFileSync, existsSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { BUILT_IN_AGENTS, findAgent, type ThinkingLevel } from "../agent/agents.ts";
import { agentLabels, launchCommand } from "../agent/launch.ts";
import { followEvents, type Following } from "../herdr/api.ts";
import { detachedRunArgs } from "../herdr/child.ts";
import { hcSync, parseJson } from "../herdr/herdr.ts";
import { type DriverOutcome, type Plan, type RunVerdict, runVerdict } from "./checks.ts";
import { renderEvidence, shotName, teardownSection } from "./evidence.ts";
import { coreUp, labEnv, type LogEntry, readLog, readRun, type RunRecord, runDir, screen, screens, startLab, stopLab } from "./lab.ts";

const HERE = dirname(fileURLToPath(import.meta.url));
/** The built-in agent that drives a lab. Always the package's own: a lab run never depends on the person's agents. */
export const DRIVER = "driver";
/** Lines of the lab agent's history kept in the transcript. */
const TRANSCRIPT_LINES = 20_000;
/** A lab agent still going after this long is stopped, and the run reports what it saw so far. */
export const DRIVER_LIMIT_MS = 20 * 60_000;

export interface VerifyOptions {
	cwd: string;
	plan: Plan;
	model: string;
	thinking: string;
	behind: boolean;
	/** The program that runs Pi, e.g. [node, cli.js]: lab panes and the lab agent run the same Pi. */
	pi: string[];
	limitMs?: number;
}

export interface VerifyHooks {
	/** Starting steps, then the lab agent's latest action every second and a half. */
	progress?: (step: string) => void;
	/** The lab is open and the lab agent is about to start. */
	started?: (record: RunRecord) => void;
}

export interface VerifyOutcome {
	id: string;
	run: string;
	folder: string;
	evidence: string;
	plan: Plan;
	outcome?: DriverOutcome;
	verdict: RunVerdict;
	problem?: string;
	warnings: string[];
	teardown: string[];
}

export interface VerifyHandle {
	/** Stop the lab agent; the run still writes its evidence and stops the lab. */
	stop(): void;
	done: Promise<VerifyOutcome>;
}

/** One line: the lab agent's latest action. */
export function describe(entry: LogEntry | undefined): string {
	switch (entry?.kind) {
		case "open":
			return `opened ${entry.pane} (${entry.program})`;
		case "type":
			return `typed in ${entry.pane}: ${entry.text.length > 40 ? `${entry.text.slice(0, 39)}…` : entry.text}`;
		case "keys":
			return `pressed ${entry.keys.join(" ")} in ${entry.pane}`;
		case "read":
			return "reading the screens";
		case "shot":
			return `took screenshot ${entry.n}`;
		case "close":
			return `closed ${entry.pane}`;
		case "check":
			return `checking ${entry.n}`;
		default:
			return "lab agent starting";
	}
}

/** What the lab agent is asked: the context, the numbered checks, and the screens now. */
export function driverTask(plan: Plan, now: string): string {
	const checks = plan.checks.map((c) => `${c.n}. ${c.title}\n${c.text.split("\n").map((line) => `   ${line}`).join("\n")}`);
	return [
		`Check ${plan.checks.length === 1 ? "this" : "these"} in the lab, in order${plan.feature ? `: ${plan.feature}` : ""}.`,
		...(plan.context ? ["", "Context:", plan.context] : []),
		"",
		"Checks:",
		...checks,
		"",
		"The lab now:",
		now,
	].join("\n");
}

/**
 * The `hc run` arguments that start the lab agent for `record` on `task` in the empty folder `cwd`:
 * the built-in `driver` agent on the run's model and thinking level, with only the lab's tools and
 * extensions (driver.ts, and the bridge when the model runs through it), and no skills, context
 * files, MCP or saved session. It reports with `lab_report`, so it gets no `agent_report`.
 */
export function driverRunArgs(record: RunRecord, task: string, cwd: string): string[] {
	const driver = findAgent(DRIVER, [BUILT_IN_AGENTS]);
	if (!driver) throw new Error(`the package has no ${DRIVER} agent in ${BUILT_IN_AGENTS}`);
	const launch = launchCommand({ ...driver, model: record.model, thinking: record.thinking as ThinkingLevel }, task, record.pi, {}, {
		report: false,
		args: [
			"--no-extensions",
			"-e", join(HERE, "driver.ts"),
			...record.driverExtensions.flatMap((extension) => ["-e", extension]),
			"--no-skills", "--no-prompt-templates", "--no-themes", "--no-context-files", "--no-mcp", "--no-session",
			"--lab-run", record.id,
		],
	});
	return detachedRunArgs({ name: driver.name, cwd, argv: launch.argv, env: launch.env, labels: agentLabels(driver.name) });
}

/**
 * The end of what the lab agent's Pi printed, from its screen as `hc read` gives it: above Pi's
 * editor, between the last two rules, and the footer under it, without hc's own `[hc]` lines or blank lines.
 */
export function lastOutput(text: string, chars = 600): string {
	const lines = text.split("\n").filter((line) => line.trim() && !line.startsWith("[hc]"));
	const rules = lines.flatMap((line, i) => (/^\s*─/.test(line) ? [i] : []));
	return lines
		.slice(0, rules.length >= 2 ? rules.at(-2) : lines.length)
		.join("\n")
		.trim()
		.slice(-chars);
}

/**
 * Whether one line of `hc events --terminal <driver>` says the lab agent stopped: why, such as
 * `it ended its turn`, or undefined while it works. A report ends its turn too; the caller tells
 * the two apart by the outcome the run recorded.
 */
export function driverStop(line: any, terminal: string): string | undefined {
	const status = (value: any) => {
		if (value?.state !== "blocked") return undefined;
		const message = typeof value.msg === "string" ? value.msg.trim() : "";
		return `it is blocked${message ? ` (${message})` : ""}`;
	};
	const finished = (data: any) => {
		if (data?.reason === "exited") return `it exited ${data.exit_code ?? ""}`.trimEnd();
		return data?.signal ? `it was ended (${data.signal})` : `it was ended (${data?.reason ?? "unknown"})`;
	};
	// The snapshot `hc events` starts with: the agent may have stopped before it was followed.
	if (Array.isArray(line?.terminals)) {
		const now = line.terminals.find((t: any) => t?.address === terminal);
		if (!now) return "it is gone from the lab's core";
		if (now.state === "finished") return finished(now);
		if (Number(now.turn) > 0 && now.status?.state !== "working") return "it ended its turn";
		return status(now.status);
	}
	if (line?.method !== "event" || line.params?.terminal !== terminal) return undefined;
	const { type, data } = line.params;
	switch (type) {
		case "turn":
			return data?.state === "error" ? "its turn ended in an error" : "it ended its turn";
		case "status":
			return status(data?.status);
		case "finished":
			return finished(data);
		case "removed":
			return "it is gone from the lab's core";
		default:
			return undefined;
	}
}

/** Whether git ignores the run folder, so evidence never shows up as a change to commit. */
function ignored(root: string, folder: string): boolean {
	return spawnSync("git", ["-C", root, "check-ignore", "-q", relative(root, folder)]).status === 0;
}

export function startVerify(options: VerifyOptions, hooks: VerifyHooks = {}): VerifyHandle {
	let stopping = false;
	/** Ends the lab agent's run early, once it has started: `stop()` calls it. */
	let halt: (() => void) | undefined;
	/** What the lab agent's terminal showed when it was ended, for the transcript. */
	let driverScreen = "";
	const limit = options.limitMs ?? DRIVER_LIMIT_MS;

	/**
	 * Runs the lab agent until it reports, stops on its own, runs out of time or is stopped, then
	 * keeps its screen and ends it. Resolves with why it stopped, if it did not report.
	 */
	async function drive(record: RunRecord): Promise<string | undefined> {
		const id = record.id;
		const env = labEnv(id);
		// An empty folder: the lab agent knows nothing of the project but what the lab shows it.
		const dir = join(runDir(id), "driver");
		mkdirSync(dir, { recursive: true });
		let terminal: string;
		try {
			terminal = parseJson(hcSync(driverRunArgs(record, driverTask(record.plan, screens(id)), dir), { env, timeout: 30_000 }))?.address;
			if (typeof terminal !== "string") throw new Error("hc run printed no terminal");
		} catch (error) {
			return `the lab agent did not start: ${(error as Error).message}`;
		}

		let last = "";
		let ticker: NodeJS.Timeout | undefined;
		let timer: NodeJS.Timeout | undefined;
		let following: Following | undefined;
		const why = await new Promise<string | undefined>((resolve) => {
			let settled = false;
			/** `stopped`: why the agent stopped working, undefined when it reported or the lab ended it. */
			const finish = (stopped: string | undefined) => {
				if (settled) return;
				settled = true;
				resolve(stopped);
			};
			halt = () => finish("it was stopped");
			if (stopping) halt();
			timer = setTimeout(() => finish(`it ran past ${Math.round(limit / 60_000)} minutes`), limit);
			ticker = setInterval(() => {
				// Once lab_report is accepted the run is over, whatever the agent says after it.
				if (readRun(id)?.outcome) return finish(undefined);
				const now = describe(readLog(id).at(-1));
				if (now !== last) hooks.progress?.((last = now));
			}, 1500);
			following = followEvents(
				["--terminal", terminal],
				(line) => {
					const stopped = driverStop(line, terminal);
					if (stopped) finish(stopped);
				},
				(ended) => finish(`the lab lost track of it (${ended})`),
				env,
			);
		});
		halt = undefined;
		clearTimeout(timer);
		clearInterval(ticker);
		following?.stop();

		// hc gives a working terminal's screen only, and an ended one's whole history: read it after the kill.
		hcSync(["kill", terminal, "--json"], { env, check: false, timeout: 30_000 });
		driverScreen = screen(id, terminal, TRANSCRIPT_LINES).trim();
		hcSync(["rm", terminal, "--json"], { env, check: false, timeout: 15_000 });

		if (readRun(id)?.outcome) return undefined;
		if (stopping) return "the lab agent was stopped before it reported";
		const tail = lastOutput(driverScreen);
		return `the lab agent did not finish: ${why ?? "it stopped"}, with no report.${tail ? ` Its last output: ${tail}` : ""}`;
	}

	/** Everything the run leaves in the project, written while the lab's own files still exist. */
	function writeRun(record: RunRecord, problem: string | undefined): { evidence: string; outcome?: DriverOutcome; verdict: RunVerdict } {
		const id = record.id;
		const now = readRun(id) ?? record;
		const outcome = now.outcome;
		const verdict = runVerdict(outcome, problem);
		mkdirSync(now.folder, { recursive: true });
		now.shots.forEach((file, i) => {
			if (existsSync(file)) copyFileSync(file, join(now.folder, shotName(i + 1)));
		});
		const log = readLog(id);
		const evidence = join(now.folder, "evidence.md");
		writeFileSync(evidence, renderEvidence({ record: now, log, outcome, verdict, problem, finished: new Date().toISOString() }));
		writeFileSync(
			join(now.folder, "transcript.log"),
			[
				"# The lab agent's screen, with its history",
				driverScreen || "(none)",
				"",
				"# The lab's log: every action and the screens after it",
				...log.map((entry) => JSON.stringify(entry)),
				"",
			].join("\n"),
		);
		return { evidence, outcome, verdict };
	}

	const done = (async (): Promise<VerifyOutcome> => {
		const record = await startLab({ ...options }, (step) => hooks.progress?.(step));
		const warnings: string[] = [];
		if (!ignored(record.project, record.folder)) {
			warnings.push(`${relative(record.project, record.folder)} is not ignored by git: add .scratch/ to .gitignore so evidence is never committed`);
		}
		hooks.started?.(record);
		let problem: string | undefined;
		let written: ReturnType<typeof writeRun> | undefined;
		let teardown: string[] = [];
		try {
			problem = stopping ? "it was stopped before the lab agent started" : await drive(record);
			written = writeRun(record, problem);
		} finally {
			hooks.progress?.("closing the lab");
			teardown = await stopLab(record.id).catch((error: Error) => [`teardown failed: ${error.message}`]);
			if (coreUp(record.id)) teardown.push("the lab's core socket is still there");
			if (written) appendFileSync(written.evidence, teardownSection(teardown));
		}
		return {
			id: record.id,
			run: record.run,
			folder: record.folder,
			evidence: written!.evidence,
			plan: record.plan,
			outcome: written!.outcome,
			verdict: written!.verdict,
			problem,
			warnings,
			teardown,
		};
	})();

	return {
		stop() {
			stopping = true;
			halt?.();
		},
		done,
	};
}
