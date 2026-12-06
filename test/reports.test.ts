/**
 * From `hc events` to the note Main shows: pure functions, fed a stream recorded from a real hc core.
 *
 * In the recording Main is t1. Before it followed: t2 runs elsewhere, t3 is Main's agent `notes`
 * with a report already written, t4 is a child of Main that is not an agent. Then the agent
 * `reviewer` starts as t5, reports done, t2 and t4 write report documents too, the reviewer
 * reports stuck, and it is removed.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { newReportWatch, noteLine, onEvent, onReport, parseReport, type Read, REPORT_MESSAGE, type ReportWatch, reportMessage } from "../extensions/agent/reports.ts";
import { ROOT } from "./pi-rpc.ts";

const [snapshot, created, reviewerDone, elsewhere, helper, reviewerStuck, finished, removed] = readFileSync(
	join(ROOT, "test", "fixtures", "report-events.jsonl"),
	"utf8",
)
	.trim()
	.split("\n")
	.map((line) => JSON.parse(line));

const DONE = { state: "done", text: "Two findings:\nextensions/a.ts:3 - unused import.\n  extensions/b.ts:9 - no test." };
const STUCK = { state: "stuck", text: "Which branch should I review?" };

/** Main after the snapshot and the reviewer's start, with the old report of `notes` read quietly. */
function following(): ReportWatch {
	const reports = newReportWatch();
	for (const read of onEvent(reports, snapshot)) onReport(reports, read, { value: { state: "done", text: "old" }, version: 1 });
	onEvent(reports, created);
	return reports;
}

test("a report document event of Main's agent becomes one note, `reviewer is done: ...`", () => {
	const reports = following();

	const reads = onEvent(reports, reviewerDone);
	assert.deepEqual(reads, [{ terminal: "t5", doc: "factory.report.t5", quiet: false }]);

	const note = onReport(reports, reads[0], { value: DONE, version: 1 });
	assert.deepEqual(note, { agent: "reviewer", terminal: "t5", state: "done", text: DONE.text });
	assert.equal(noteLine(note!), "reviewer is done: Two findings: extensions/a.ts:3 - unused import. extensions/b.ts:9 - no test.");
});

test("a stuck report says so", () => {
	const reports = following();
	onReport(reports, onEvent(reports, reviewerDone)[0], { value: DONE, version: 1 });

	const note = onReport(reports, onEvent(reports, reviewerStuck)[0], { value: STUCK, version: 2 });
	assert.equal(noteLine(note!), "reviewer is stuck: Which branch should I review?");
});

test("the snapshot reads Main's agents' reports quietly, so a report Main already had is not shown again", () => {
	const reports = newReportWatch();
	const reads = onEvent(reports, snapshot);
	assert.deepEqual(reads, [{ terminal: "t3", doc: "factory.report.t3", quiet: true }]);
	assert.equal(onReport(reports, reads[0], { value: { state: "done", text: "old" }, version: 1 }), undefined);
	assert.deepEqual([...reports.agents], [["t3", "notes"]], "t4 is Main's child but not an agent");
});

test("a snapshot after missed events shows a report that came in the gap, and only once", () => {
	const reports = following();
	const later = { ...snapshot, terminals: [...snapshot.terminals, created.params.data] };

	const reads = onEvent(reports, later);
	assert.ok(reads.every((read: Read) => !read.quiet));
	const t5 = reads.find((read: Read) => read.terminal === "t5")!;
	assert.equal(onReport(reports, t5, { value: DONE, version: 1 })?.agent, "reviewer");
	assert.equal(onReport(reports, t5, { value: DONE, version: 1 }), undefined, "the same version again is old news");
	const t3 = reads.find((read: Read) => read.terminal === "t3")!;
	assert.equal(onReport(reports, t3, { value: { state: "done", text: "old" }, version: 1 }), undefined, "notes' report was already seen");
});

test("a report written while the snapshot's quiet read was out is shown once, not passed over", () => {
	const reports = newReportWatch();
	const [quiet] = onEvent(reports, snapshot);
	assert.equal(quiet.quiet, true);
	// notes (t3) reports again after Main followed: its doc event announces version 2 before the quiet read returns it.
	const event = { ...reviewerDone, params: { ...reviewerDone.params, data: { name: "factory.report.t3", version: 2 } } };
	const [announced] = onEvent(reports, event);

	assert.equal(onReport(reports, quiet, { value: STUCK, version: 2 })?.state, "stuck", "the quiet read passed over a new report");
	assert.equal(onReport(reports, announced, { value: STUCK, version: 2 }), undefined, "the same report shown twice");
});

test("reports of terminals that are not Main's agents are not read", () => {
	const reports = following();
	assert.deepEqual(onEvent(reports, elsewhere), [], "t2 is not Main's child");
	assert.deepEqual(onEvent(reports, helper), [], "t4 is Main's child but not an agent");
});

test("an older version read after a newer one is not shown", () => {
	const reports = following();
	const first = onEvent(reports, reviewerDone)[0];
	const second = onEvent(reports, reviewerStuck)[0];
	assert.equal(onReport(reports, second, { value: STUCK, version: 2 })?.state, "stuck");
	assert.equal(onReport(reports, first, { value: DONE, version: 1 }), undefined);
});

test("a removed agent is forgotten, and its finish alone makes no note", () => {
	const reports = following();
	assert.deepEqual(onEvent(reports, finished), []);
	assert.deepEqual(onEvent(reports, removed), []);
	assert.equal(reports.agents.has("t5"), false);
	assert.deepEqual(onEvent(reports, reviewerDone), []);
});

test("only a document an agent_report wrote is a report", () => {
	assert.deepEqual(parseReport(DONE), DONE);
	assert.equal(parseReport(null), undefined, "a deleted document");
	assert.equal(parseReport({ state: "working", text: "x" }), undefined);
	assert.equal(parseReport({ state: "done" }), undefined);
	assert.equal(noteLine({ agent: "reviewer", terminal: "t5", state: "done", text: "  " }), "reviewer is done.");
	assert.match(reportMessage({ agent: "reviewer", terminal: "t5", state: "done", text: "  " }).content, /it is done:\n\n\(no text\)$/);
});

test("one report becomes one message for Main's next prompt, hidden, saying who reported", () => {
	const reports = following();
	const note = onReport(reports, onEvent(reports, reviewerDone)[0], { value: DONE, version: 1 })!;

	assert.deepEqual(reportMessage(note), {
		customType: REPORT_MESSAGE,
		content: `Report from reviewer, an agent the person started with /agent beside you (terminal t5); it is done:\n\n${DONE.text}`,
		display: false,
		details: note,
	});
});

test("several reports become one message each", () => {
	const reports = following();
	const reads = [reviewerDone, elsewhere, helper, reviewerStuck].flatMap((record) => onEvent(reports, record));
	const docs = [
		{ value: DONE, version: 1 },
		{ value: STUCK, version: 2 },
	];
	const messages = reads.map((read, i) => onReport(reports, read, docs[i])).flatMap((note) => (note ? [reportMessage(note).content] : []));

	assert.equal(messages.length, 2);
	assert.match(messages[0], /^Report from reviewer, .* it is done:\n\nTwo findings:/);
	assert.match(messages[1], /^Report from reviewer, .* it is stuck and needs the person:\n\nWhich branch should I review\?$/);
});
