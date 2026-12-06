/**
 * /lab - try something in a private Herdr lab, then report and clean up.
 *
 * 1. Launch "Herdr Lab": a renamed copy of Herdr on its own core and app home.
 * 2. Give it its own Pi profile, linked to your model logins, and a fresh copy of this
 *    project's tracked files.
 * 3. A lab agent in the background drives it through hc: it types and presses keys in its panes.
 * 4. It reads the pane text back and screenshots the window, and judges only from those.
 * 5. The report of what was typed and what appeared is written, then the lab stops: its window
 *    closes, its core stops and the scratch copy is deleted. The result shows up here.
 *
 * Your everyday Herdr, its core and your Pi profile are never addressed.
 *
 * Usage: /lab [--behind] <what to try> | /lab stop | /lab --help
 */
import { type ChildProcess, spawn } from "node:child_process";
import { closeSync, existsSync, mkdirSync, openSync, readFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { ExtensionAPI, ExtensionCommandContext } from "@earendil-works/pi-coding-agent";
import { Box, Text } from "@earendil-works/pi-tui";
import { DRIVER_TOOLS } from "./driver.ts";
import {
	appendTeardown,
	coreUp,
	findExecutable,
	isLabId,
	labEnv,
	listLabs,
	type LogEntry,
	projectOf,
	readLog,
	readRun,
	runDir,
	screens,
	startLab,
	stopLab,
	writeReport,
} from "./lab.ts";

const HERE = dirname(fileURLToPath(import.meta.url));
const REPORT_TYPE = "lab-report";
const HELP_FLAGS = new Set(["--help", "-h"]);
/** A lab agent that is still going after this long is stopped, and the lab reports what it saw so far. */
const DRIVER_LIMIT_MS = 20 * 60_000;

/** Parsed `/lab [--behind] <what to try>` or `/lab stop`. */
type LabArgs = { kind: "help" } | { kind: "stop" } | { kind: "try"; behind: boolean; task: string };

/**
 * Only a leading `--behind` and the word `stop` are tokenized. The rest is the task, kept
 * verbatim. `--` starts the task early, for a task that begins with "stop" or "-".
 */
function parseArgs(raw: string): LabArgs {
	let rest = raw.trim();
	if (!rest || HELP_FLAGS.has(rest.toLowerCase())) return { kind: "help" };
	if (/^stop$/i.test(rest)) return { kind: "stop" };
	const flag = /^--behind(?=\s|$)/i.exec(rest);
	const behind = !!flag;
	if (flag) rest = rest.slice(flag[0].length).trim();
	if (/^--(\s|$)/.test(rest)) rest = rest.slice(2).trim();
	else if (rest.startsWith("-")) throw new Error(`Unknown option ${rest.split(/\s/)[0]}`);
	if (!rest) throw new Error("Say what to try in the lab");
	return { kind: "try", behind, task: rest };
}

type Theme = ExtensionCommandContext["ui"]["theme"];

/**
 * Printed with notify("info"), which only adds a line to the chat view: nothing is
 * written to the session and no agent turn starts. Every segment is styled explicitly
 * because notify wraps the whole text in "dim" and inner colors would reset it.
 */
function helpText(theme: Theme): string {
	const title = (s: string) => theme.fg("accent", theme.bold(s));
	const heading = (s: string) => theme.fg("text", theme.bold(s));
	const cmd = (s: string) => theme.fg("accent", s);
	const body = (s: string) => theme.fg("muted", s);
	const row = (left: string, right: string, width: number) => `  ${cmd(left.padEnd(width))}  ${body(right)}`;

	return [
		`${title("/lab")}${body(" - try something in a private Herdr lab, then report and clean up")}`,
		"",
		heading("Usage"),
		`  ${cmd("/lab [--behind] <what to try>")}`,
		`  ${cmd("/lab stop")}`,
		`  ${cmd("/lab --help")}`,
		"",
		heading("Arguments"),
		row("what to try", "plain words: what to type and press, and what should appear", 15),
		row("--behind", "open the lab window behind this one", 15),
		row("--", "start the task here, e.g. when it begins with stop or -", 15),
		row("stop", "close labs this conversation started, and ones left behind", 15),
		row("--help, -h", "show this guide, without starting anything", 15),
		"",
		heading("What happens"),
		body("  1. Herdr Lab opens: a renamed copy of Herdr with its own core and app home."),
		body("     Your Herdr, its core and its terminals are never addressed."),
		body("  2. It gets its own Pi profile, linked to your model logins, with your global"),
		body("     extensions, your Pi packages and this model, and a fresh copy of this"),
		body("     project's tracked files (as they are now, uncommitted changes included;"),
		body("     untracked files stay out). With pi-claude-bridge installed, Anthropic models"),
		body("     run through it there: anthropic/<model> becomes claude-bridge/<model>."),
		body("  3. A lab agent in the background drives it through hc: it opens panes, types"),
		body("     and presses keys. It has no file, shell or web tools of its own."),
		body("  4. It reads the pane text back and screenshots the window, and judges only from"),
		body("     those: every finding quotes a screen the lab captured, or cites a screenshot."),
		body("  5. The report (what was typed, what appeared, the findings, the screenshots) is"),
		body("     saved in ~/.lab/reports/<project>/. Then the lab stops: its window closes, its"),
		body("     core stops and the scratch copy is deleted. The result shows up here."),
		body("  The lab agent uses this conversation's model and thinking level; runs cost tokens."),
		body("  One lab at a time per conversation. You can keep working while it runs."),
		"",
		heading("Examples"),
		row("/lab run ls and check README.md is listed", "try something in a shell pane", 52),
		row("/lab open pi, type /split. Does the picker open?", "try a Pi command in the lab", 52),
		row("/lab --behind open pi and run /lab --help", "the same, with the window behind yours", 52),
		row("/lab -- stop the clock with ctrl+c in P1", "a task starting with \"stop\"", 52),
		row("/lab stop", "close a lab that is still open", 52),
	].join("\n");
}

const TASK_EXAMPLE = "open pi, type /split. Does the picker open?";

/**
 * Hints while the arguments are typed: the next part, and examples to insert with Tab.
 * Free text (the task) gets no menu, so Enter runs the command.
 */
function argumentCompletions(prefix: string) {
	const item = (value: string, label: string, description: string) => ({ value, label, description });
	const typed = prefix.trimStart();
	if (typed === "") {
		return [
			item(TASK_EXAMPLE, "what to try", "plain words: what to type and press, and what should appear"),
			item("--behind ", "--behind", "open the lab window behind this one"),
			item("stop", "stop", "close labs this conversation started, and ones left behind"),
			item("--help", "--help", "show the /lab guide here, without starting anything"),
		];
	}
	const behind = /^--behind(\s*)$/i.exec(typed);
	if (behind) {
		if (!behind[1]) return null;
		return [item(`${typed}${TASK_EXAMPLE}`, "what to try", "plain words: what to type and press, and what should appear")];
	}
	if (/^--?[a-z]*$/i.test(typed) && typed !== "--") {
		const flags = [
			item("--behind ", "--behind", "open the lab window behind this one"),
			item("--help", "--help", "show the /lab guide here, without starting anything"),
		].filter((flag) => flag.value.trim().startsWith(typed.toLowerCase()) && flag.value.trim() !== typed.toLowerCase());
		return flags.length ? flags : null;
	}
	if ("stop".startsWith(typed.toLowerCase()) && typed.toLowerCase() !== "stop") {
		return [item("stop", "stop", "close labs this conversation started, and ones left behind")];
	}
	return null;
}

/**
 * The program this pi is running, so the lab runs the same version. Looking `pi` up on
 * PATH can find a different install (e.g. a global npm pi ahead of the managed one).
 */
function currentPiCommand(): string[] {
	const script = process.argv[1];
	if (script && existsSync(script) && /^(node|nodejs|bun)(\.exe)?$/i.test(basename(process.execPath))) {
		return [process.execPath, script];
	}
	if (/^pi(\.exe)?$/i.test(basename(process.execPath))) return [process.execPath];
	return [findExecutable("pi") ?? "pi"];
}

/** One line for the footer: the lab's latest action. */
function describe(entry: LogEntry | undefined): string {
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
		default:
			return "lab agent starting";
	}
}

function tailOf(file: string, chars: number): string {
	try {
		return readFileSync(file, "utf8").trim().slice(-chars);
	} catch {
		return "";
	}
}

interface ReportDetails {
	id: string;
	task: string;
	result: "pass" | "fail" | "unclear" | "unfinished";
	summary?: string;
	report: string;
	teardown: string[];
}

function isRunning(pid: number): boolean {
	try {
		process.kill(pid, 0);
		return true;
	} catch {
		return false;
	}
}

const MARK: Record<ReportDetails["result"], string> = { pass: "✓", fail: "✗", unclear: "?", unfinished: "…" };

interface ActiveLab {
	id?: string;
	child?: ChildProcess;
	stopping: boolean;
}

export default function (pi: ExtensionAPI) {
	/** This conversation's lab, from the moment it starts until its teardown finished. */
	let active: ActiveLab | undefined;

	pi.registerMessageRenderer(REPORT_TYPE, (message, { expanded, outputPad }, theme) => {
		const details = message.details as ReportDetails | undefined;
		const box = new Box(outputPad, 1, (s) => theme.bg("customMessageBg", s));
		if (!details) {
			box.addChild(new Text(String(message.content), 0, 0));
			return box;
		}
		const color = details.result === "pass" ? "success" : details.result === "fail" ? "error" : "warning";
		const title = `${theme.fg(color, theme.bold(`${MARK[details.result]} Lab ${details.result}`))}${theme.fg("dim", `  ${details.id} · ${details.task}`)}`;
		const lines = expanded
			? theme.fg("muted", String(message.content))
			: [
					details.summary ? theme.fg("muted", details.summary) : "",
					theme.fg("dim", `Report: ${details.report}`),
					theme.fg("dim", `Teardown: ${details.teardown.join(", ")}`),
				]
					.filter(Boolean)
					.join("\n");
		box.addChild(new Text(`${title}\n${lines}`, 0, 0));
		return box;
	});

	/** Runs the lab agent in the background and resolves with why it stopped, if it did not finish. */
	function drive(id: string, ctx: ExtensionCommandContext, lab: ActiveLab): Promise<string | undefined> {
		const record = readRun(id)!;
		const dir = join(runDir(id), "driver");
		mkdirSync(dir, { recursive: true });
		const logPath = join(runDir(id), "logs", "driver.log");
		const out = openSync(logPath, "a");
		const task = [`Try this in the lab: ${record.task}`, "", "The lab now:", screens(id)].join("\n");
		const child = spawn(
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
				task,
			],
			// An empty folder: the lab agent knows nothing of the project but what the lab shows it.
			{ cwd: dir, env: labEnv(id), stdio: ["ignore", out, out] },
		);
		lab.child = child;
		const ticker = setInterval(() => ctx.ui.setStatus("lab", `Lab ${id}: ${describe(readLog(id).at(-1))}`), 1500);
		return new Promise((resolve) => {
			const limit = setTimeout(() => child.kill("SIGTERM"), DRIVER_LIMIT_MS);
			const finish = (problem: string | undefined) => {
				clearTimeout(limit);
				clearInterval(ticker);
				closeSync(out);
				resolve(problem);
			};
			child.on("error", (error) => finish(`the lab agent did not start: ${error.message}`));
			child.on("exit", (code, signal) => {
				if (readRun(id)?.report) return finish(undefined);
				if (lab.stopping) return finish("The lab agent was stopped with /lab stop before it reported.");
				const why = signal === "SIGTERM" ? `it ran past ${DRIVER_LIMIT_MS / 60_000} minutes` : signal ? `it was ended (${signal})` : `it exited ${code} without reporting`;
				const last = tailOf(logPath, 600);
				finish(`The lab agent did not finish: ${why}.${last ? ` Its last output: ${last}` : ""}`);
			});
		});
	}

	async function runLab(args: { behind: boolean; task: string }, ctx: ExtensionCommandContext, lab: ActiveLab): Promise<void> {
		const model = `${ctx.model!.provider}/${ctx.model!.id}`;
		const thinking = pi.getThinkingLevel();
		const record = await startLab(
			{ cwd: ctx.cwd, task: args.task, model, thinking, behind: args.behind, pi: currentPiCommand() },
			(step) => ctx.ui.setStatus("lab", `Lab: ${step}…`),
		);
		lab.id = record.id;
		ctx.ui.notify(`Lab ${record.id} is open (Herdr Lab). The lab agent is trying: ${args.task}`, "info");

		let report: string | undefined;
		let teardown: string[] = [];
		let problem: string | undefined;
		try {
			problem = lab.stopping ? "It was stopped with /lab stop before the lab agent started." : await drive(record.id, ctx, lab);
			report = readRun(record.id)?.report ?? writeReport(record.id, undefined, problem);
		} finally {
			ctx.ui.setStatus("lab", `Lab ${record.id}: closing`);
			teardown = await stopLab(record.id).catch((error: Error) => [`teardown failed: ${error.message}`]);
			if (coreUp(record.id)) teardown.push("the lab's core socket is still there");
			if (report) appendTeardown(report, teardown);
			ctx.ui.setStatus("lab", undefined);
		}

		// The run's folder is gone after teardown: the result comes from the report.
		const reportText = readFileSync(report, "utf8");
		const result = (/^- Result: \S+ (pass|fail|unclear)$/m.exec(reportText)?.[1] ?? "unfinished") as ReportDetails["result"];
		const findings = reportText.split("## What was typed and what appeared")[0];
		const summary = /## What the lab agent found\n\n([^\n]+)/.exec(reportText)?.[1] ?? problem;
		const details: ReportDetails = { id: record.id, task: args.task, result, summary, report, teardown };
		pi.sendMessage(
			{
				customType: REPORT_TYPE,
				content: `${findings.trim()}\n\nFull report: ${report}\nTeardown: ${teardown.join(", ")}`,
				display: true,
				details,
			},
			{ triggerTurn: false },
		);
	}

	/** Stop this conversation's lab, and labs whose conversation is gone. Never another live conversation's lab. */
	async function stop(ctx: ExtensionCommandContext): Promise<void> {
		const lines: string[] = [];
		if (active) {
			active.stopping = true;
			active.child?.kill("SIGTERM");
			lines.push(`Stopping ${active.id ?? "the lab that is starting"}; its report follows.`);
		}
		for (const lab of listLabs()) {
			if (lab.id === active?.id) continue;
			if (lab.ownerPid && lab.ownerPid !== process.pid && isRunning(lab.ownerPid)) {
				lines.push(`${lab.id} belongs to another running pi (pid ${lab.ownerPid}); left alone.`);
				continue;
			}
			const done = await stopLab(lab.id).catch((error: Error) => [`failed: ${error.message}`]);
			lines.push(`${lab.id}: ${done.join(", ")}.`);
		}
		ctx.ui.notify(lines.length ? lines.join("\n") : "No lab is open.", "info");
	}

	pi.on("session_shutdown", async () => {
		if (!active) return;
		active.stopping = true;
		active.child?.kill("SIGTERM");
		if (active.id && isLabId(active.id)) await stopLab(active.id).catch(() => {});
		active = undefined;
	});

	pi.registerCommand("lab", {
		// pi doesn't forward argumentHint for extension commands, so the examples live here.
		description: "Try something in a private Herdr lab, then report and clean up. e.g. /lab open pi and type /split, /lab stop, /lab --help",
		getArgumentCompletions: argumentCompletions,
		handler: async (raw, ctx) => {
			let args: LabArgs;
			try {
				args = parseArgs(raw);
			} catch (error) {
				ctx.ui.notify(`${error instanceof Error ? error.message : String(error)}. Run /lab --help for usage.`, "warning");
				return;
			}
			if (args.kind === "help") {
				if (ctx.hasUI) ctx.ui.notify(helpText(ctx.ui.theme), "info");
				else process.stdout.write(`${helpText(ctx.ui.theme)}\n`);
				return;
			}
			if (args.kind === "stop") return stop(ctx);
			if (active) {
				ctx.ui.notify(`Lab ${active.id ?? ""} is still running; wait for its report, or /lab stop.`.replace("  ", " "), "warning");
				return;
			}
			if (!ctx.model) {
				ctx.ui.notify("No model is selected: the lab agent uses this conversation's model. Choose one with /model.", "warning");
				return;
			}
			try {
				projectOf(ctx.cwd);
			} catch (error) {
				ctx.ui.notify(`${error instanceof Error ? error.message : String(error)}.`, "warning");
				return;
			}
			const lab: ActiveLab = { stopping: false };
			active = lab;
			// The lab runs in the background: the command returns, and the result arrives as a message.
			void runLab(args, ctx, lab)
				.catch((error: Error) => {
					ctx.ui.setStatus("lab", undefined);
					ctx.ui.notify(`Lab failed: ${error.message}`, "error");
				})
				.finally(() => {
					if (active === lab) active = undefined;
				});
		},
	});
}
