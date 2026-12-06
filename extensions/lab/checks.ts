/**
 * What a lab run checks, and how its checks add up to a verdict.
 *
 * A plan comes from a feature file of the project's manual (docs/manual/<feature>.md, the shape
 * make-verify writes), from checks given one by one, or from one /lab task. Every step under
 * "## Steps" is a check, and so is the "## Behind it" section; the rest is context the lab agent
 * reads before it starts.
 *
 * Pure: no files, no processes.
 */

/** One thing to try and what should be seen. */
export interface Check {
	n: number;
	title: string;
	text: string;
}

export interface Plan {
	/** Where the checks came from: a file relative to the project, "command line" or "/lab". */
	source: string;
	/** The feature's name, when the checks came from a feature file. */
	feature?: string;
	/** What the lab agent reads before the checks: what the feature is, entry points, preconditions, gotchas. */
	context: string;
	checks: Check[];
}

/** What the lab agent decided for one check. `manual` is never the lab's: see the verify skill. */
export type CheckVerdict = "pass" | "fail" | "not driven";

export interface CheckResult {
	check: number;
	verdict: CheckVerdict;
	/** What happened; for fail, what was seen instead; for not driven, what the lab could not reach. */
	note: string;
	/** Copied exactly from a screen the lab captured. Required unless not driven. */
	quote?: string;
	shot?: number;
}

/** What the lab agent hands in with lab_report. */
export interface DriverOutcome {
	summary: string;
	results: CheckResult[];
}

export type RunVerdict =
	| { kind: "done" }
	| { kind: "done-not-driven"; notDriven: number[] }
	| { kind: "not-done"; failed: number[] }
	| { kind: "unfinished"; why: string };

export function planFromTask(task: string): Plan {
	return { source: "/lab", context: "", checks: [{ n: 1, title: task, text: task }] };
}

export function planFromChecks(texts: string[]): Plan {
	if (texts.length === 0) throw new Error("give at least one check");
	return {
		source: "command line",
		context: "",
		checks: texts.map((text, i) => ({ n: i + 1, title: firstLine(text), text: text.trim() })),
	};
}

/** `## Name` sections of a Markdown file, with the text before the first one under "". */
function sections(markdown: string): Map<string, string> {
	const out = new Map<string, string>();
	let name = "";
	let body: string[] = [];
	let fenced = false;
	for (const line of markdown.split("\n")) {
		if (/^\s*(```|~~~)/.test(line)) fenced = !fenced;
		const heading = fenced ? null : /^##\s+(.+?)\s*$/.exec(line);
		if (heading) {
			out.set(name, body.join("\n").trim());
			name = heading[1].toLowerCase();
			body = [];
		} else body.push(line);
	}
	out.set(name, body.join("\n").trim());
	return out;
}

/** Top-level `- ` bullets, each with its indented continuation lines. Other lines are left out. */
function bullets(text: string): { items: string[]; rest: string } {
	const items: string[][] = [];
	const rest: string[] = [];
	let current: string[] | undefined;
	for (const line of text.split("\n")) {
		if (/^[-*]\s+/.test(line)) {
			current = [line.replace(/^[-*]\s+/, "")];
			items.push(current);
		} else if (current && (/^\s+\S/.test(line) || line.trim() === "")) {
			if (line.trim()) current.push(line.trim());
		} else {
			current = undefined;
			rest.push(line);
		}
	}
	return { items: items.map((item) => item.join("\n").trim()), rest: rest.join("\n").trim() };
}

const firstLine = (text: string) => {
	const line = text.trim().split("\n")[0].trim();
	return line.length > 80 ? `${line.slice(0, 79)}…` : line;
};

/** `**Open it.** Run x.` -> title "Open it", or the first line when the step has no bold lead. */
function stepTitle(step: string): string {
	const bold = /^\*\*(.+?)\*\*/.exec(step);
	return bold ? bold[1].replace(/[.:]\s*$/, "").trim() : firstLine(step);
}

/** A feature file of the manual as a plan: each step and the Behind it section are checks. */
export function planFromFeature(markdown: string, source: string): Plan {
	const parts = sections(markdown);
	const intro = parts.get("") ?? "";
	const feature = /^#\s+(.+?)\s*$/m.exec(intro)?.[1];
	if (!feature) throw new Error(`${source} has no "# " title: it is not a feature file of the manual`);
	const steps = parts.get("steps");
	if (steps === undefined) throw new Error(`${source} has no "## Steps" section`);
	const { items, rest: stepNotes } = bullets(steps);
	if (items.length === 0) throw new Error(`${source} has no steps under "## Steps"`);

	const checks: Check[] = items.map((step, i) => ({ n: i + 1, title: stepTitle(step), text: step }));
	const behind = parts.get("behind it");
	if (behind) checks.push({ n: checks.length + 1, title: "Behind it", text: behind });

	const context = [
		intro.replace(/^#\s+.+$/m, "").trim(),
		parts.get("entry points") ? `Entry points:\n${parts.get("entry points")}` : "",
		stepNotes,
		parts.get("gotchas") ? `Gotchas:\n${parts.get("gotchas")}` : "",
	]
		.filter(Boolean)
		.join("\n\n");
	return { source, feature, context, checks };
}

/**
 * Checks every result against the plan: exactly one per check, evidence where a verdict needs it.
 * Returns the problems, empty when the outcome is acceptable.
 */
export function outcomeProblems(plan: Plan, outcome: DriverOutcome, shots: number): string[] {
	const problems: string[] = [];
	const seen = new Set<number>();
	for (const result of outcome.results) {
		const known = plan.checks.some((check) => check.n === result.check);
		if (!known) problems.push(`there is no check ${result.check}`);
		else if (seen.has(result.check)) problems.push(`check ${result.check} has more than one result`);
		seen.add(result.check);
		if (result.verdict !== "not driven" && !result.quote?.trim()) problems.push(`check ${result.check}: a ${result.verdict} needs a quote`);
		if (result.shot && result.shot > shots) problems.push(`check ${result.check}: there is no screenshot ${result.shot}`);
	}
	const missing = plan.checks.filter((check) => !seen.has(check.n)).map((check) => check.n);
	if (missing.length) problems.push(`no result for check${missing.length > 1 ? "s" : ""} ${missing.join(", ")}`);
	return problems;
}

export function runVerdict(outcome: DriverOutcome | undefined, why = "the lab agent did not report"): RunVerdict {
	if (!outcome) return { kind: "unfinished", why };
	const failed = outcome.results.filter((r) => r.verdict === "fail").map((r) => r.check);
	if (failed.length) return { kind: "not-done", failed };
	const notDriven = outcome.results.filter((r) => r.verdict === "not driven").map((r) => r.check);
	if (notDriven.length) return { kind: "done-not-driven", notDriven };
	return { kind: "done" };
}

/** The verdict line of evidence.md, in the verify skill's words. */
export function verdictLine(verdict: RunVerdict, plan: Plan): string {
	const named = (ns: number[]) => ns.map((n) => `${n} (${plan.checks.find((c) => c.n === n)?.title ?? "?"})`).join(", ");
	switch (verdict.kind) {
		case "done":
			return "**Done**";
		case "done-not-driven":
			return `**Done, with ${verdict.notDriven.length} not driven**: ${named(verdict.notDriven)}`;
		case "not-done":
			return `**Not done**: ${named(verdict.failed)} failed`;
		case "unfinished":
			return `**Not done**: unfinished, ${verdict.why}`;
	}
}

/** Exit code for a run: 0 done, 1 a check failed, 2 the lab could not finish, 3 done with checks not driven. */
export function exitCode(verdict: RunVerdict): number {
	return { done: 0, "not-done": 1, unfinished: 2, "done-not-driven": 3 }[verdict.kind];
}
