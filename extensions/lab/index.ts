/**
 * /lab - check something in a private Herdr lab, keep the evidence, then clean up.
 *
 * 1. Launch "Herdr Lab": a renamed copy of Herdr on its own core and app home.
 * 2. Give it its own Pi profile, linked to your model logins, and a fresh copy of this
 *    project's tracked files.
 * 3. A lab agent in the background drives it through hc: it types and presses keys in its panes.
 * 4. It reads the pane text back and screenshots the window, and judges only from those.
 * 5. The evidence goes to .scratch/verify/<run>/ in the project, then the lab stops: its window
 *    closes, its core stops and the scratch copy is deleted. The result shows up here.
 *
 * A /lab task is a verify run with one check; `factory-lab verify` (bin/) runs the checks of a
 * feature file the same way, from a shell or an agent. This extension puts that command on the
 * PATH of the shells Pi starts.
 *
 * Your everyday Herdr, its core and your Pi profile are never addressed.
 *
 * Usage: /lab [--behind] <what to try> | /lab stop | /lab --help
 */
import { existsSync } from "node:fs";
import { basename, delimiter, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { ExtensionAPI, ExtensionCommandContext } from "@earendil-works/pi-coding-agent";
import { Box, Text } from "@earendil-works/pi-tui";
import { type CheckVerdict, planFromTask, type RunVerdict } from "./checks.ts";
import { findExecutable, isLabId, listLabs, projectOf, stopLab } from "./lab.ts";
import { startVerify, type VerifyHandle, type VerifyOutcome } from "./verify.ts";

const BIN = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "bin");
const RESULT_TYPE = "lab-result";
const HELP_FLAGS = new Set(["--help", "-h"]);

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
		`${title("/lab")}${body(" - check something in a private Herdr lab, keep the evidence, clean up")}`,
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
		body("     those: a pass or fail quotes a screen the lab captured, or cites a screenshot."),
		body("  5. The evidence (the verdict, what was typed, what appeared, the screenshots) is"),
		body("     saved in .scratch/verify/<run>/ in this project. Then the lab stops: its window"),
		body("     closes, its core stops and the scratch copy is deleted. The result shows up here."),
		body("  To check a feature of docs/manual/ from a shell or an agent: factory-lab verify."),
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

/** factory-lab on the PATH of every shell Pi starts, so an agent runs it by name. */
function exposeCommand(): void {
	const path = process.env.PATH ?? "";
	if (!path.split(delimiter).includes(BIN)) process.env.PATH = [BIN, path].filter(Boolean).join(delimiter);
}

interface ResultDetails {
	id: string;
	run: string;
	task: string;
	verdict: RunVerdict["kind"];
	check?: CheckVerdict;
	note?: string;
	evidence: string;
	teardown: string[];
	warnings: string[];
}

const LOOK: Record<RunVerdict["kind"], { mark: string; word: string; color: "success" | "error" | "warning" }> = {
	done: { mark: "✓", word: "pass", color: "success" },
	"not-done": { mark: "✗", word: "fail", color: "error" },
	"done-not-driven": { mark: "?", word: "not driven", color: "warning" },
	unfinished: { mark: "…", word: "unfinished", color: "warning" },
};

function isRunning(pid: number): boolean {
	try {
		process.kill(pid, 0);
		return true;
	} catch {
		return false;
	}
}

interface ActiveLab {
	handle?: VerifyHandle;
	id?: string;
	stopping: boolean;
}

export default function (pi: ExtensionAPI) {
	exposeCommand();

	/** This conversation's lab, from the moment it starts until its teardown finished. */
	let active: ActiveLab | undefined;

	pi.registerMessageRenderer(RESULT_TYPE, (message, { expanded, outputPad }, theme) => {
		const details = message.details as ResultDetails | undefined;
		const box = new Box(outputPad, 1, (s) => theme.bg("customMessageBg", s));
		if (!details) {
			box.addChild(new Text(String(message.content), 0, 0));
			return box;
		}
		const look = LOOK[details.verdict];
		const title = `${theme.fg(look.color, theme.bold(`${look.mark} Lab ${look.word}`))}${theme.fg("dim", `  ${details.run} · ${details.task}`)}`;
		const lines = expanded
			? theme.fg("muted", String(message.content))
			: [
					details.note ? theme.fg("muted", details.note) : "",
					...details.warnings.map((w) => theme.fg("warning", w)),
					theme.fg("dim", `Evidence: ${details.evidence}`),
					theme.fg("dim", `Teardown: ${details.teardown.join(", ")}`),
				]
					.filter(Boolean)
					.join("\n");
		box.addChild(new Text(`${title}\n${lines}`, 0, 0));
		return box;
	});

	function show(task: string, result: VerifyOutcome): void {
		const only = result.outcome?.results[0];
		const note = only?.note ?? result.problem;
		const details: ResultDetails = {
			id: result.id,
			run: result.run,
			task,
			verdict: result.verdict.kind,
			check: only?.verdict,
			note,
			evidence: result.evidence,
			teardown: result.teardown,
			warnings: result.warnings,
		};
		const content = [
			`Lab ${LOOK[result.verdict.kind].word}: ${task}`,
			note ? `\n${note}` : "",
			result.outcome ? `\n${result.outcome.summary}` : "",
			...result.warnings.map((w) => `\nWarning: ${w}`),
			`\nEvidence: ${result.evidence}`,
			`Teardown: ${result.teardown.join(", ")}`,
		].join("\n");
		pi.sendMessage({ customType: RESULT_TYPE, content, display: true, details }, { triggerTurn: false });
	}

	async function runLab(args: { behind: boolean; task: string }, ctx: ExtensionCommandContext, lab: ActiveLab): Promise<void> {
		const handle = startVerify(
			{
				cwd: ctx.cwd,
				plan: planFromTask(args.task),
				model: `${ctx.model!.provider}/${ctx.model!.id}`,
				thinking: pi.getThinkingLevel(),
				behind: args.behind,
				pi: currentPiCommand(),
			},
			{
				progress: (step) => ctx.ui.setStatus("lab", `Lab${lab.id ? ` ${lab.id}` : ""}: ${step}`),
				started: (record) => {
					lab.id = record.id;
					ctx.ui.notify(`Lab ${record.id} is open (Herdr Lab). The lab agent is checking: ${args.task}`, "info");
				},
			},
		);
		lab.handle = handle;
		if (lab.stopping) handle.stop();
		try {
			show(args.task, await handle.done);
		} finally {
			ctx.ui.setStatus("lab", undefined);
		}
	}

	/** Stop this conversation's lab, and labs whose owner is gone. Never another live owner's lab. */
	async function stop(ctx: ExtensionCommandContext): Promise<void> {
		const lines: string[] = [];
		if (active) {
			active.stopping = true;
			active.handle?.stop();
			lines.push(`Stopping ${active.id ?? "the lab that is starting"}; its evidence follows.`);
		}
		for (const lab of listLabs()) {
			if (lab.id === active?.id) continue;
			if (lab.ownerPid && lab.ownerPid !== process.pid && isRunning(lab.ownerPid)) {
				lines.push(`${lab.id} belongs to another running process (pid ${lab.ownerPid}); left alone.`);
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
		active.handle?.stop();
		if (active.id && isLabId(active.id)) await stopLab(active.id).catch(() => {});
		active = undefined;
	});

	pi.registerCommand("lab", {
		// pi doesn't forward argumentHint for extension commands, so the examples live here.
		description: "Check something in a private Herdr lab, keep the evidence, clean up. e.g. /lab open pi and type /split, /lab stop, /lab --help",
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
				ctx.ui.notify(`Lab ${active.id ?? ""} is still running; wait for its result, or /lab stop.`.replace("  ", " "), "warning");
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
