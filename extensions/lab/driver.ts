/**
 * The lab agent's tools. /lab starts it as a headless Pi with only these tools (--no-extensions,
 * --tools allowlist) in an empty folder: it cannot read files, run a shell or reach the web.
 * It can only drive the lab the way a person would and report what the lab showed it.
 *
 * Not auto-discovered: Pi loads only index.ts from an extension folder.
 */
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import {
	closePane,
	isLabId,
	openPane,
	pressKeys,
	readRun,
	readScreens,
	screenshot,
	typeInPane,
	updateRun,
	type Verdict,
	wasCaptured,
	writeReport,
} from "./lab.ts";

export const DRIVER_TOOLS = ["lab_open", "lab_type", "lab_keys", "lab_read", "lab_shot", "lab_close", "lab_report"];

const text = (t: string) => ({ content: [{ type: "text" as const, text: t }], details: {} });

/**
 * Pi runs a message's tool calls in parallel. A person does one thing at a time, and each
 * action's screens must show only its own effect: the lab runs its actions one after another.
 */
let queue: Promise<unknown> = Promise.resolve();
function serial<T>(work: () => Promise<T> | T): Promise<T> {
	const next = queue.then(work, work);
	queue = next.catch(() => {});
	return next;
}

export default function (pi: ExtensionAPI) {
	pi.registerFlag("lab-run", { type: "string", description: "The lab this agent drives." });
	const lab = () => {
		const id = pi.getFlag("lab-run");
		if (typeof id !== "string" || !isLabId(id) || !readRun(id)) throw new Error("This agent was not started by /lab.");
		return id;
	};

	pi.registerTool({
		name: "lab_open",
		label: "Lab · open a pane",
		description:
			'Open a new pane beside the others, in the copy of the project. "shell" is a login shell; "pi" starts Pi on the lab\'s profile (your extensions, this model). Returns every pane\'s screen.',
		parameters: Type.Object({ program: Type.Union([Type.Literal("shell"), Type.Literal("pi")]) }),
		async execute(_call, params) {
			return text(await serial(() => openPane(lab(), params.program)));
		},
	});

	pi.registerTool({
		name: "lab_type",
		label: "Lab · type",
		description:
			"Type text into a pane. enter (default true) submits it; enter false types it key by key and leaves it in the input, to see what appears while typing (a menu, a hint). Waits until the screens stop changing, then returns every pane's screen.",
		parameters: Type.Object({
			pane: Type.String({ description: "P1, P2… or a terminal address such as t5" }),
			text: Type.String({ minLength: 1, maxLength: 4000 }),
			enter: Type.Optional(Type.Boolean()),
		}),
		async execute(_call, params) {
			return text(await serial(() => typeInPane(lab(), params.pane, params.text, params.enter ?? true)));
		},
	});

	pi.registerTool({
		name: "lab_keys",
		label: "Lab · press keys",
		description: "Press named keys in a pane: enter, esc, tab, up, down, left, right, backspace, space, ctrl+c, alt+x, f5, or a single character. Returns every pane's screen.",
		parameters: Type.Object({
			pane: Type.String(),
			keys: Type.Array(Type.String({ minLength: 1, maxLength: 20 }), { minItems: 1, maxItems: 32 }),
		}),
		async execute(_call, params) {
			return text(await serial(() => pressKeys(lab(), params.pane, params.keys)));
		},
	});

	pi.registerTool({
		name: "lab_read",
		label: "Lab · read",
		description: "Read the end of one pane's screen, or of every pane. history adds that many lines from above the visible screen. Lists every pane, including ones a command opened.",
		parameters: Type.Object({
			pane: Type.Optional(Type.String()),
			lines: Type.Optional(Type.Integer({ minimum: 5, maximum: 300 })),
			history: Type.Optional(Type.Integer({ minimum: 0, maximum: 2000 })),
		}),
		async execute(_call, params) {
			return text(await serial(() => readScreens(lab(), params.pane, params.lines ?? 40, params.history ?? 0)));
		},
	});

	pi.registerTool({
		name: "lab_shot",
		label: "Lab · screenshot",
		description: "Take a screenshot of the Herdr Lab window and look at it. Numbered from 1; a finding can cite it.",
		parameters: Type.Object({}),
		async execute() {
			const shot = await serial(() => screenshot(lab()));
			return {
				content: [
					{ type: "text" as const, text: `Screenshot ${shot.n} of the Herdr Lab window:` },
					{ type: "image" as const, data: shot.data, mimeType: shot.mimeType },
				],
				details: {},
			};
		},
	});

	pi.registerTool({
		name: "lab_close",
		label: "Lab · close a pane",
		description: "Close a pane you opened (never P1). Returns the panes that remain.",
		parameters: Type.Object({ pane: Type.String() }),
		async execute(_call, params) {
			return text(await serial(() => closePane(lab(), params.pane)));
		},
	});

	pi.registerTool({
		name: "lab_report",
		label: "Lab · report",
		description:
			"Finish: one finding per thing you tried (tried, expected, saw, pass or fail). Every finding quotes a screen the lab returned to you, copied exactly, from the moment it shows; shot adds the number of a screenshot that also shows it. Needs at least one screenshot. The lab then writes the report and closes itself. Stop after this.",
		parameters: Type.Object({
			result: Type.Union([Type.Literal("pass"), Type.Literal("fail"), Type.Literal("unclear")]),
			summary: Type.String({ minLength: 1, maxLength: 1200, description: "Two or three sentences: what was tried and what happened." }),
			findings: Type.Array(
				Type.Object({
					tried: Type.String({ minLength: 1, maxLength: 400 }),
					expected: Type.String({ minLength: 1, maxLength: 400 }),
					saw: Type.String({ minLength: 1, maxLength: 600 }),
					verdict: Type.Union([Type.Literal("pass"), Type.Literal("fail")]),
					quote: Type.String({ minLength: 1, maxLength: 400, description: "Copied exactly from a screen a tool returned" }),
					shot: Type.Optional(Type.Integer({ minimum: 1, description: "A screenshot that also shows it" })),
				}),
				{ minItems: 1, maxItems: 20 },
			),
		}),
		async execute(_call, params) {
			await serial(() => undefined); // after every action already asked for
			const id = lab();
			const record = readRun(id)!;
			if (record.shots.length === 0) throw new Error("Take a screenshot with lab_shot before reporting.");
			const problems: string[] = [];
			params.findings.forEach((f, i) => {
				// Schema-checked arguments: the trust boundary where a model's evidence is checked against what the lab captured.
				if (!wasCaptured(id, f.quote)) problems.push(`finding ${i + 1}: the quote is not on any screen the lab captured; copy it exactly`);
				if (f.shot && f.shot > record.shots.length) problems.push(`finding ${i + 1}: there is no screenshot ${f.shot}`);
			});
			if (problems.length) throw new Error(`Report not accepted:\n${problems.join("\n")}`);
			const verdict: Verdict = { result: params.result, summary: params.summary, findings: params.findings };
			const report = writeReport(id, verdict);
			updateRun(id, { report, result: params.result, summary: params.summary });
			return text(`Report written: ${report}. Done: stop now.`);
		},
	});
}
