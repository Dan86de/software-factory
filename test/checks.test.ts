import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import {
	type DriverOutcome,
	exitCode,
	outcomeProblems,
	planFromChecks,
	planFromFeature,
	planFromTask,
	runVerdict,
	verdictLine,
} from "../extensions/lab/checks.ts";

const FIXTURES = join(dirname(fileURLToPath(import.meta.url)), "fixtures");
const feature = readFileSync(join(FIXTURES, "add-expense.md"), "utf8");

test("a feature file's steps become checks in order, then Behind it", () => {
	const plan = planFromFeature(feature, "docs/manual/add-expense.md");
	assert.equal(plan.feature, "Add an expense");
	assert.equal(plan.source, "docs/manual/add-expense.md");
	assert.deepEqual(
		plan.checks.map((c) => `${c.n} ${c.title}`),
		[
			"1 Open the form from the button",
			"2 Open the form from the keyboard",
			"3 Refuse an empty amount",
			"4 Save one",
			"5 Add from the CLI",
			"6 See it on the page",
			"7 Behind it",
		],
	);
});

test("a step keeps its continuation lines, so the check says what to see", () => {
	const plan = planFromFeature(feature, "add-expense.md");
	assert.equal(
		plan.checks[0].text,
		'**Open the form from the button.** Run `drive click button "Add expense"`.\nA dialog named `New expense` opens with focus in `Amount`.',
	);
	assert.match(plan.checks[6].text, /select amount_cents, category, note from expenses/);
});

test("the rest of a feature file is context: what it is, entry points and gotchas, not steps", () => {
	const plan = planFromFeature(feature, "add-expense.md");
	assert.match(plan.context, /^A user records what they spent/);
	assert.match(plan.context, /Entry points:\n- The `Add expense` button/);
	assert.match(plan.context, /Gotchas:\n- Amounts are stored in cents/);
	assert.doesNotMatch(plan.context, /Open the form from the button/);
});

test("lines under Steps that are not steps, such as preconditions, are context", () => {
	const plan = planFromFeature("# F\n\nWhat.\n\n## Steps\n\nPreconditions: one expense.\n\n- **Open it.** Run `x`.\n  It opens.\n", "f.md");
	assert.equal(plan.checks.length, 1);
	assert.match(plan.context, /Preconditions: one expense\./);
});

test("a step without a bold lead is titled by its first line", () => {
	const plan = planFromFeature("# F\n\n## Steps\n\n- Run `tally --help`.\n  It prints usage.\n", "f.md");
	assert.equal(plan.checks[0].title, "Run `tally --help`.");
});

test("a file that is not a feature of the manual is refused with the reason", () => {
	assert.throws(() => planFromFeature("no title\n\n## Steps\n- x\n", "f.md"), /has no "# " title/);
	assert.throws(() => planFromFeature("# F\n\nNo steps here.\n", "f.md"), /has no "## Steps" section/);
	assert.throws(() => planFromFeature("# F\n\n## Steps\n\nJust prose.\n", "f.md"), /has no steps/);
});

test("checks given one by one, and a /lab task, are numbered from 1", () => {
	assert.deepEqual(
		planFromChecks(["Run ls; README.md is listed", "Run pwd"]).checks.map((c) => [c.n, c.title]),
		[
			[1, "Run ls; README.md is listed"],
			[2, "Run pwd"],
		],
	);
	assert.throws(() => planFromChecks([]), /at least one check/);
	assert.deepEqual(planFromTask("open pi").checks, [{ n: 1, title: "open pi", text: "open pi" }]);
});

const plan = planFromChecks(["one", "two", "three"]);
const outcome = (...verdicts: ("pass" | "fail" | "not driven")[]): DriverOutcome => ({
	summary: "s",
	results: verdicts.map((verdict, i) => ({ check: i + 1, verdict, note: "n", quote: verdict === "not driven" ? undefined : "q" })),
});

test("the run is done only when every check passed", () => {
	const verdict = runVerdict(outcome("pass", "pass", "pass"));
	assert.deepEqual(verdict, { kind: "done" });
	assert.equal(verdictLine(verdict, plan), "**Done**");
	assert.equal(exitCode(verdict), 0);
});

test("one failed check makes the run not done, even beside checks not driven", () => {
	const verdict = runVerdict(outcome("pass", "fail", "not driven"));
	assert.deepEqual(verdict, { kind: "not-done", failed: [2] });
	assert.equal(verdictLine(verdict, plan), "**Not done**: 2 (two) failed");
	assert.equal(exitCode(verdict), 1);
});

test("checks not driven are named, and the run is done with them", () => {
	const verdict = runVerdict(outcome("pass", "not driven", "not driven"));
	assert.equal(verdictLine(verdict, plan), "**Done, with 2 not driven**: 2 (two), 3 (three)");
	assert.equal(exitCode(verdict), 3);
});

test("a run whose lab agent never reported is unfinished, with the reason", () => {
	const verdict = runVerdict(undefined, "it ran past 20 minutes");
	assert.equal(verdictLine(verdict, plan), "**Not done**: unfinished, it ran past 20 minutes");
	assert.equal(exitCode(verdict), 2);
});

test("a report needs exactly one result per check, and a quote for every pass or fail", () => {
	assert.deepEqual(outcomeProblems(plan, outcome("pass", "fail", "not driven"), 1), []);
	const bad: DriverOutcome = {
		summary: "s",
		results: [
			{ check: 1, verdict: "pass", note: "n" },
			{ check: 1, verdict: "fail", note: "n", quote: "q" },
			{ check: 9, verdict: "pass", note: "n", quote: "q", shot: 4 },
		],
	};
	assert.deepEqual(outcomeProblems(plan, bad, 2), [
		"check 1: a pass needs a quote",
		"check 1 has more than one result",
		"there is no check 9",
		"check 9: there is no screenshot 4",
		"no result for checks 2, 3",
	]);
});

test("typing key by key sends a capital as shift and its letter, since hc types a bare P as p", async () => {
	const { keysFor } = await import("../extensions/lab/lab.ts");
	assert.deepEqual(keysFor("Run P1"), ["shift+r", "u", "n", "space", "shift+p", "1"]);
	assert.deepEqual(keysFor("/split ./a-b"), ["/", "s", "p", "l", "i", "t", "space", ".", "/", "a", "-", "b"]);
});

test("typing key by key refuses what hc has no key for, instead of typing something else", async () => {
	const { keysFor } = await import("../extensions/lab/lab.ts");
	assert.throws(() => keysFor("hello?"), /cannot type "\?": .* or type with enter: true, which pastes any text/);
	assert.throws(() => keysFor("zażółć!"), /cannot type "ż" "ó" "ł" "ć" "!"/);
});
