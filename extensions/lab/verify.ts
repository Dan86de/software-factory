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
 * - transcript.log  the lab agent's own output, then the lab's log of every action
 */
import { type ChildProcess, spawn, spawnSync } from "node:child_process";
import { appendFileSync, closeSync, copyFileSync, existsSync, mkdirSync, openSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { type DriverOutcome, type Plan, type RunVerdict, runVerdict } from "./checks.ts";
import { renderEvidence, shotName, teardownSection } from "./evidence.ts";
import { coreUp, labEnv, type LogEntry, readLog, readRun, type RunRecord, runDir, screens, startLab, stopLab } from "./lab.ts";

const HERE = dirname(fileURLToPath(import.meta.url));
/** The lab agent's tools, all registered by driver.ts. */
export const DRIVER_TOOLS = ["lab_open", "lab_type", "lab_keys", "lab_read", "lab_shot", "lab_close", "lab_check", "lab_report"];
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

function tailOf(file: string, chars: number): string {
	try {
		return readFileSync(file, "utf8").trim().slice(-chars);
	} catch {
		return "";
	}
}

/** Whether git ignores the run folder, so evidence never shows up as a change to commit. */
function ignored(root: string, folder: string): boolean {
	return spawnSync("git", ["-C", root, "check-ignore", "-q", relative(root, folder)]).status === 0;
}

export function startVerify(options: VerifyOptions, hooks: VerifyHooks = {}): VerifyHandle {
	let stopping = false;
	let child: ChildProcess | undefined;
	const limit = options.limitMs ?? DRIVER_LIMIT_MS;

	/** Runs the lab agent and resolves with why it stopped, if it did not report. */
	function drive(record: RunRecord): Promise<string | undefined> {
		const id = record.id;
		const dir = join(runDir(id), "driver");
		mkdirSync(dir, { recursive: true });
		const logPath = join(runDir(id), "logs", "driver.log");
		const out = openSync(logPath, "a");
		child = spawn(
			record.pi[0],
			[
				...record.pi.slice(1),
				"-p",
				"--no-extensions",
				"-e", join(HERE, "driver.ts"),
				...record.driverExtensions.flatMap((extension) => ["-e", extension]),
				"--tools", DRIVER_TOOLS.join(","),
				"--no-skills", "--no-prompt-templates", "--no-themes", "--no-context-files", "--no-mcp", "--no-session",
				"--model", record.model,
				"--thinking", record.thinking,
				"--append-system-prompt", join(HERE, "driver.md"),
				"--lab-run", id,
				driverTask(record.plan, screens(id)),
			],
			// An empty folder: the lab agent knows nothing of the project but what the lab shows it.
			{ cwd: dir, env: labEnv(id), stdio: ["ignore", out, out] },
		);
		let last = "";
		const ticker = setInterval(() => {
			const now = describe(readLog(id).at(-1));
			if (now !== last) hooks.progress?.((last = now));
		}, 1500);
		return new Promise((resolve) => {
			const timer = setTimeout(() => child?.kill("SIGTERM"), limit);
			let settled = false;
			const finish = (problem: string | undefined) => {
				if (settled) return;
				settled = true;
				clearTimeout(timer);
				clearInterval(ticker);
				closeSync(out);
				resolve(problem);
			};
			child!.on("error", (error) => finish(`the lab agent did not start: ${error.message}`));
			child!.on("exit", (code, signal) => {
				if (readRun(id)?.outcome) return finish(undefined);
				if (stopping) return finish("the lab agent was stopped before it reported");
				const why = signal === "SIGTERM" ? `it ran past ${Math.round(limit / 60_000)} minutes` : signal ? `it was ended (${signal})` : `it exited ${code} without reporting`;
				const last = tailOf(logPath, 600);
				finish(`the lab agent did not finish: ${why}.${last ? ` Its last output: ${last}` : ""}`);
			});
		});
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
		const driverLog = tailOf(join(runDir(id), "logs", "driver.log"), 1 << 20);
		writeFileSync(
			join(now.folder, "transcript.log"),
			[
				"# The lab agent's output",
				driverLog || "(none)",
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
			child?.kill("SIGTERM");
		},
		done,
	};
}
