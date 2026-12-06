/**
 * The lab agent's tools. The lab starts the built-in `driver` agent (agents/lab/driver/agent.md) as an
 * interactive Pi in its own core with only these tools (--no-extensions, --tools allowlist) in an
 * empty folder: it cannot read files, run a shell or reach the web.
 * It can only drive the lab the way a person would and report what the lab showed it.
 *
 * Not auto-discovered: Pi loads only index.ts from an extension folder.
 */
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import { type DriverOutcome, outcomeProblems } from "./checks.ts";
import {
	beginCheck,
	closePane,
	isLabId,
	openPane,
	pressKeys,
	readRun,
	readScreens,
	screenshot,
	typeInPane,
	updateRun,
	wasCaptured,
} from "./lab.ts";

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
			"Type text into a pane. enter (default true) pastes any text and submits it; enter false types it key by key and leaves it in the input, to see what appears while typing (a menu, a hint): only letters, digits, space and - = [ ] \\ ; ' , . / ` can be typed that way. Waits until the screens stop changing, then returns every pane's screen.",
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
		name: "lab_check",
		label: "Lab · start a check",
		description:
			"Start check n. Every action after this, until the next lab_check, is that check's evidence. Call it before the first action of each check, in order. Returns the check and every pane's screen.",
		parameters: Type.Object({ check: Type.Integer({ minimum: 1 }) }),
		async execute(_call, params) {
			return text(await serial(() => beginCheck(lab(), params.check)));
		},
	});

	pi.registerTool({
		name: "lab_report",
		label: "Lab · report",
		description:
			'Finish: exactly one result per check. pass: the product did what the check says. fail: it did not; the note says what was seen instead. not driven: the check needs something the lab cannot reach; the note names it. A pass or fail quotes a screen the lab returned to you, copied exactly, from the moment it shows; shot adds a screenshot that also shows it. Needs at least one screenshot. The lab then writes the evidence and closes itself. Stop after this.',
		parameters: Type.Object({
			summary: Type.String({ minLength: 1, maxLength: 1200, description: "Two or three sentences: what was checked and what happened." }),
			results: Type.Array(
				Type.Object({
					check: Type.Integer({ minimum: 1 }),
					verdict: Type.Union([Type.Literal("pass"), Type.Literal("fail"), Type.Literal("not driven")]),
					note: Type.String({ minLength: 1, maxLength: 600 }),
					quote: Type.Optional(Type.String({ minLength: 1, maxLength: 400, description: "Copied exactly from a screen a tool returned" })),
					shot: Type.Optional(Type.Integer({ minimum: 1, description: "A screenshot that also shows it" })),
				}),
				{ minItems: 1, maxItems: 50 },
			),
		}),
		async execute(_call, params) {
			await serial(() => undefined); // after every action already asked for
			const id = lab();
			const record = readRun(id)!;
			const outcome: DriverOutcome = { summary: params.summary, results: params.results };
			// Schema-checked arguments: the trust boundary where a model's evidence is checked against the plan and what the lab captured.
			const problems = outcomeProblems(record.plan, outcome, record.shots.length);
			const driven = params.results.some((r) => r.verdict !== "not driven");
			if (driven && record.shots.length === 0) problems.push("take a screenshot with lab_shot before reporting");
			for (const r of params.results) {
				if (r.quote && !wasCaptured(id, r.quote)) problems.push(`check ${r.check}: the quote is not on any screen the lab captured; copy it exactly`);
			}
			if (problems.length) throw new Error(`Report not accepted:\n${problems.join("\n")}`);
			updateRun(id, { outcome });
			return text("Report accepted. The lab writes the evidence and closes. Stop now.");
		},
	});
}
