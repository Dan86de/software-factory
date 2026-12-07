/**
 * `agent_run`'s pure parts: which agent a call names, the job line an agent it starts gets, and the
 * result text its report becomes. Starting the agent in a pane is driven in docs/manual/agent-run.md.
 */
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { BUILT_IN_AGENTS, READ_ONLY_TOOLS } from "../extensions/agent/agents.ts";
import { launchCommand, REPORT_LINE, REPORT_TOOL, RUN_LABEL, RUN_REPORT_LINE, runLabels } from "../extensions/agent/launch.ts";
import { requestedAgent, runAgent, runResult } from "../extensions/agent/run.ts";

const DIRS = [BUILT_IN_AGENTS];

test("a call names an agent file, or a one-off agent with a capital letter first, on the caller's model", () => {
	assert.equal(requestedAgent({ agent: "reviewer", task: "x" }, DIRS, "a/b").name, "reviewer");
	const prover = requestedAgent({ agent: "SpecProver", task: "x" }, DIRS, "a/b");
	assert.deepEqual([prover.name, prover.model, prover.tools], ["specprover", "a/b", READ_ONLY_TOOLS]);
	assert.throws(() => requestedAgent({ agent: "nobody", task: "x" }, DIRS, "a/b"), /no agent file called nobody; a one-off agent's name starts with a capital letter/);
	assert.throws(() => requestedAgent({ agent: "Reviewer", task: "x" }, DIRS, "a/b"), /would take the name of the agent file/);
});

test("an agent agent_run starts is told its report is its whole answer, and is labelled so its caller shows no note", () => {
	const prover = requestedAgent({ agent: "SpecProver", task: "x" }, DIRS, "a/b");
	const job = (argv: string[]) => argv[argv.indexOf("--append-system-prompt") + 1];
	const run = launchCommand(prover, "Prove it.", ["pi"], {}, { work: true, run: true });
	assert.ok(job(run.argv).endsWith(RUN_REPORT_LINE));
	assert.ok(run.argv.includes(`${READ_ONLY_TOOLS.join(",")},write,edit,bash,${REPORT_TOOL}`));
	assert.ok(job(launchCommand(prover, "x", ["pi"], {}).argv).endsWith(REPORT_LINE));
	assert.deepEqual(runLabels("specprover"), { "factory.agent": "specprover", [RUN_LABEL]: "agent_run" });
});

test("a report becomes the tool's result; an agent that stopped without one is an error with its screen", () => {
	assert.equal(runResult({ agent: "changereviewer", terminal: "t7", state: "done", text: "Review: HEAD..working tree\\nFixed: none" }), "changereviewer is done:\n\nReview: HEAD..working tree\\nFixed: none");
	assert.equal(runResult({ agent: "changereviewer", terminal: "t7", state: "done", text: " " }), "changereviewer is done, with an empty report.");
	assert.equal(runResult({ agent: "specprover", terminal: "t8", state: "stuck", text: "No spec at that path." }), "specprover is stuck and needs the person:\n\nNo spec at that path.");
	assert.throws(
		() => runResult({ agent: "bugprover", terminal: "t9", state: "stopped", text: "ended its turn without a report (done)", screen: { text: "All passing.\n" } }),
		{ message: "bugprover stopped without a report: ended its turn without a report (done). Its screen when it stopped:\n\nAll passing." },
	);
});

test("agent_run refuses an empty task and an unknown agent before it starts anything", async () => {
	const exec = async () => {
		throw new Error("nothing may run");
	};
	const context = { exec, dirs: DIRS, cwd: mkdtempSync(join(tmpdir(), "run-")), pi: ["pi"], env: {} };
	await assert.rejects(runAgent({ agent: "reviewer", task: "  " }, context), /the task is empty/);
	await assert.rejects(runAgent({ agent: "nobody", task: "x" }, context), /no agent file called nobody/);
});
