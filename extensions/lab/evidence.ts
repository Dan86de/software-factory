/**
 * evidence.md: what a verify run decided and everything it did to decide it, in the shape the
 * verify skill asks for. Each check's section holds its verdict, its note, what was captured,
 * and every action taken for it with the screens that followed.
 *
 * Pure: the caller reads the record and log and writes the file.
 */
import { type DriverOutcome, type RunVerdict, verdictLine } from "./checks.ts";
import type { LogEntry, RunRecord } from "./lab.ts";

export interface EvidenceInput {
	record: RunRecord;
	log: LogEntry[];
	outcome?: DriverOutcome;
	verdict: RunVerdict;
	/** Why the run did not finish, or anything else a reader must see first. */
	problem?: string;
	finished: string;
}

const fence = (text: string) => {
	const ticks = "`".repeat(Math.max(3, ...[...text.matchAll(/`+/g)].map((m) => m[0].length + 1)));
	return `${ticks}text\n${text}\n${ticks}`;
};
const code = (text: string) => `\`${text.replace(/`/g, "'")}\``;
const quoted = (text: string) => text.split("\n").map((line) => `> ${line}`.trimEnd()).join("\n");

/** The file a screenshot is kept as, beside evidence.md. */
export const shotName = (n: number) => `shot-${n}.png`;

/** One action and the screens after it, as a numbered step. */
function step(entry: LogEntry, n: number): string[] {
	switch (entry.kind) {
		case "open":
			return [`${n}. Opened ${entry.pane} (${entry.program})`, "", fence(entry.screens), ""];
		case "type":
			return [`${n}. Typed in ${entry.pane}: ${code(entry.text)}${entry.enter ? " then Enter" : ""}`, "", fence(entry.screens), ""];
		case "keys":
			return [`${n}. Pressed in ${entry.pane}: ${entry.keys.join(" ")}`, "", fence(entry.screens), ""];
		case "read":
			return [`${n}. Read the screens`, "", fence(entry.screens), ""];
		case "close":
			return [`${n}. Closed ${entry.pane}`, "", fence(entry.screens), ""];
		case "shot":
			return [`${n}. Screenshot ${entry.n}`, "", `![Screenshot ${entry.n}](${shotName(entry.n)})`, ""];
		default:
			return [];
	}
}

/** The log split at check marks: what came before the first check, then each check's entries. */
function byCheck(log: LogEntry[]): { before: LogEntry[]; checks: Map<number, LogEntry[]> } {
	const before: LogEntry[] = [];
	const checks = new Map<number, LogEntry[]>();
	let current = before;
	for (const entry of log) {
		if (entry.kind === "check") {
			current = checks.get(entry.n) ?? [];
			checks.set(entry.n, current);
		} else current.push(entry);
	}
	return { before, checks };
}

function actions(entries: LogEntry[]): string[] {
	const lines: string[] = [];
	let n = 0;
	for (const entry of entries) {
		if (entry.kind === "note") lines.push(`- ${entry.text}`, "");
		else lines.push(...step(entry, ++n));
	}
	return lines;
}

export function renderEvidence({ record, log, outcome, verdict, problem, finished }: EvidenceInput): string {
	const { plan, git } = record;
	const checks = plan.checks.length === 1 ? "1 check" : `${plan.checks.length} checks`;
	const source = plan.feature ? `${checks} of ${plan.feature}, from ${plan.source}` : `${checks}, from ${plan.source}`;
	const lines: string[] = [
		`# Verify run ${record.run}`,
		"",
		`- Verdict: ${verdictLine(verdict, plan)}`,
		`- Checks: ${source}`,
		`- Commit: ${git.commit.slice(0, 12)} on ${git.branch}, tree ${git.dirty ? "dirty: the lab copied tracked files as they were, uncommitted changes included" : "clean"}`,
		`- Lab: ${record.id}, Herdr Lab ${record.app?.version ?? "?"} on its own core and Pi profile, with a fresh copy of the project's tracked files`,
		`- Driven by: ${record.model}, thinking ${record.thinking}, through panes, keys, screens and screenshots only`,
		`- Started ${record.created}, finished ${finished}`,
		"",
	];
	if (problem) lines.push(quoted(problem), "");
	if (outcome) lines.push("## Summary", "", outcome.summary, "");
	if (plan.context) lines.push("## Context", "", plan.context, "");

	const split = byCheck(log);
	if (split.before.length) lines.push("## Before the first check", "", ...actions(split.before));

	for (const check of plan.checks) {
		const result = outcome?.results.find((r) => r.check === check.n);
		lines.push(`## Check ${check.n} · ${check.title}`, "");
		if (result) {
			lines.push(`- Verdict: ${result.verdict}`, `- Note: ${result.note}`);
			if (result.quote) {
				const shot = result.shot ? `, also in [screenshot ${result.shot}](${shotName(result.shot)})` : "";
				// Inline code cannot hold a line break: a quote over several lines gets its own block.
				if (result.quote.includes("\n")) lines.push(`- Captured${shot}:`, "", fence(result.quote));
				else lines.push(`- Captured: ${code(result.quote)}${shot}`);
			}
		} else lines.push("- Verdict: not decided: the run ended before the lab agent reported");
		lines.push("", quoted(check.text), "");
		const done = split.checks.get(check.n);
		if (done?.length) lines.push("What was done:", "", ...actions(done));
		else lines.push("Nothing was done under this check's mark; any decision came from the screens of the steps before it.", "");
	}
	return `${lines.join("\n").trimEnd()}\n`;
}

/** The teardown, appended once the lab has stopped. */
export function teardownSection(done: string[]): string {
	return `\n## Teardown\n\n${done.map((d) => `- ${d}`).join("\n")}\n`;
}
