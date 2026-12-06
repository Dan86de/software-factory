import assert from "node:assert/strict";
import { test } from "node:test";
import { type DriverOutcome, planFromChecks, runVerdict } from "../extensions/lab/checks.ts";
import { renderEvidence, teardownSection } from "../extensions/lab/evidence.ts";
import type { LogEntry, RunRecord } from "../extensions/lab/lab.ts";

const plan = planFromChecks(["Run ls; README.md is listed", "Open a browser at /"]);
const record = {
	id: "lab-a1b2c3",
	run: "20261206-123456-a1b2c3",
	folder: "/p/.scratch/verify/20261206-123456-a1b2c3",
	plan,
	git: { commit: "0123456789abcdef", branch: "main", dirty: true, tree: "t" },
	project: "/p",
	model: "claude-bridge/claude-opus-5-5",
	thinking: "high",
	created: "2026-12-06T12:34:56.000Z",
	app: { bin: "x", version: "0.1.20" },
	shots: ["/lab/shot-1.png"],
} as unknown as RunRecord;

const at = "2026-12-06T12:35:00.000Z";
const log: LogEntry[] = [
	{ kind: "note", at, text: "copied 3 tracked files" },
	{ kind: "open", at, pane: "P1", program: "shell", screens: "Panes now: P1\n--- P1 ---\n$" },
	{ kind: "check", at, n: 1 },
	{ kind: "type", at, pane: "P1", text: "ls", enter: true, screens: "Panes now: P1\n--- P1 ---\n$ ls\nREADME.md" },
	{ kind: "shot", at, n: 1, file: "/lab/shot-1.png" },
	{ kind: "check", at, n: 2 },
];
const outcome: DriverOutcome = {
	summary: "ls listed README.md; the lab has no browser.",
	results: [
		{ check: 1, verdict: "pass", note: "README.md is listed", quote: "README.md", shot: 1 },
		{ check: 2, verdict: "not driven", note: "needs a browser" },
	],
};

const evidence = renderEvidence({ record, log, outcome, verdict: runVerdict(outcome), finished: "2026-12-06T12:40:00.000Z" });

test("evidence opens with the verdict, the commit and branch, and whether the tree was dirty", () => {
	const head = evidence.split("\n## ")[0];
	assert.match(head, /^# Verify run 20261206-123456-a1b2c3\n/);
	assert.match(head, /- Verdict: \*\*Done, with 1 not driven\*\*: 2 \(Open a browser at \/\)/);
	assert.match(head, /- Commit: 0123456789ab on main, tree dirty: the lab copied tracked files as they were/);
	assert.match(head, /- Checks: 2 checks, from command line/);
});

test("each check has its verdict, note, what was captured, and only its own actions", () => {
	const one = evidence.split("## Check 1 · ")[1].split("## Check 2")[0];
	assert.match(one, /- Verdict: pass\n- Note: README.md is listed\n- Captured: `README.md`, also in \[screenshot 1\]\(shot-1.png\)/);
	assert.match(one, /> Run ls; README.md is listed/);
	assert.match(one, /1\. Typed in P1: `ls` then Enter\n\n```text\nPanes now: P1\n--- P1 ---\n\$ ls\nREADME.md\n```/);
	assert.match(one, /2\. Screenshot 1\n\n!\[Screenshot 1\]\(shot-1.png\)/);
	assert.doesNotMatch(one, /Opened P1/);
});

test("what happened before the first check stays out of every check", () => {
	const before = evidence.split("## Before the first check")[1].split("## Check 1")[0];
	assert.match(before, /- copied 3 tracked files/);
	assert.match(before, /1\. Opened P1 \(shell\)/);
});

test("a check with no actions says so instead of borrowing another's", () => {
	const two = evidence.split("## Check 2 · ")[1];
	assert.match(two, /- Verdict: not driven\n- Note: needs a browser\n/);
	assert.doesNotMatch(two, /Captured/);
	assert.match(two, /Nothing was done under this check's mark/);
});

test("a run that never reported says why, and marks every check undecided", () => {
	const unfinished = renderEvidence({
		record,
		log,
		verdict: runVerdict(undefined, "it ran past 20 minutes"),
		problem: "the lab agent did not finish: it ran past 20 minutes.",
		finished: at,
	});
	assert.match(unfinished, /- Verdict: \*\*Not done\*\*: unfinished, it ran past 20 minutes/);
	assert.match(unfinished, /\n> the lab agent did not finish: it ran past 20 minutes\.\n/);
	assert.equal(unfinished.match(/- Verdict: not decided/g)?.length, 2);
});

test("a quote over several lines is kept as a block, not broken inline code", () => {
	const multi: DriverOutcome = {
		summary: "s",
		results: [
			{ check: 1, verdict: "pass", note: "n", quote: "hello from the lab\nhello Daniel", shot: 1 },
			{ check: 2, verdict: "not driven", note: "n" },
		],
	};
	const text = renderEvidence({ record, log, outcome: multi, verdict: runVerdict(multi), finished: at });
	assert.match(text, /- Captured, also in \[screenshot 1\]\(shot-1.png\):\n\n```text\nhello from the lab\nhello Daniel\n```/);
});

test("the teardown section lists what stopping the lab did", () => {
	assert.equal(teardownSection(["window closed", "core stopped"]), "\n## Teardown\n\n- window closed\n- core stopped\n");
});
