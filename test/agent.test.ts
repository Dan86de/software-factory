/**
 * Agent files and the launcher's pi command: pure functions, no Pi or Herdr.
 */
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { type AgentDefinition, BUILT_IN_AGENTS, findAgent, parseAgentFile } from "../extensions/agent/agents.ts";
import { launchCommand, REPORT_ENV, REPORT_LINE } from "../extensions/agent/launch.ts";

const REVIEWER = `---
name: reviewer
description: Reviews a change against the repo's standards in a context that did not write it.
model: claude-bridge/claude-opus-5-5
thinking: high
tools: read, grep, find, ls, bash
---

Run the review-change skill on the diff you are given.
`;

test("an agent file's front matter says how Pi starts it, and its body is the job", () => {
	assert.deepEqual(parseAgentFile(REVIEWER, "reviewer/agent.md"), {
		name: "reviewer",
		description: "Reviews a change against the repo's standards in a context that did not write it.",
		model: "claude-bridge/claude-opus-5-5",
		thinking: "high",
		tools: ["read", "grep", "find", "ls", "bash"],
		job: "Run the review-change skill on the diff you are given.",
		source: "reviewer/agent.md",
	});
});

test("model, thinking and tools are optional", () => {
	const agent = parseAgentFile("---\nname: notes\ndescription: Takes notes.\n---\nTake notes.\n", "notes/agent.md");
	assert.equal(agent.model, undefined);
	assert.equal(agent.thinking, undefined);
	assert.equal(agent.tools, undefined);
	assert.equal(agent.job, "Take notes.");
});

test("a file that is not an agent file is refused with the file and the reason", () => {
	const file = (front: string, body = "Do it.") => `---\n${front}\n---\n${body}\n`;
	const base = "name: a\ndescription: d";
	assert.throws(() => parseAgentFile("name: a\n", "f"), /f has no front matter/);
	assert.throws(() => parseAgentFile(file("description: d"), "f"), /f: name "" must be/);
	assert.throws(() => parseAgentFile(file("name: Reviewer\ndescription: d"), "f"), /name "Reviewer" must be 1-32 of a-z 0-9 - _/);
	assert.throws(() => parseAgentFile(file("name: stop\ndescription: d"), "f"), /name "stop" is taken by \/agent stop/);
	assert.throws(() => parseAgentFile(file("name: a"), "f"), /description is missing/);
	assert.throws(() => parseAgentFile(file(`${base}\nmodle: x/y`), "f"), /unknown key "modle"/);
	assert.throws(() => parseAgentFile(file(`${base}\nname: b`), "f"), /"name" is set twice/);
	assert.throws(() => parseAgentFile(file(`${base}\nmodel: opus`), "f"), /model "opus" must be provider\/id/);
	assert.throws(() => parseAgentFile(file(`${base}\nthinking: huge`), "f"), /thinking "huge" must be one of off, minimal/);
	assert.throws(() => parseAgentFile(file(`${base}\ntools: ,`), "f"), /tools is empty/);
	assert.throws(() => parseAgentFile(file(base, ""), "f"), /the body, the agent's job, is empty/);
	assert.throws(() => parseAgentFile(file(`${base}\njust words`), "f"), /"just words" is not a "key: value" line/);
});

test("an agent is found by its folder, and a file named for another agent is refused", (t) => {
	const dir = mkdtempSync(join(tmpdir(), "agents-"));
	t.after(() => rmSync(dir, { recursive: true, force: true }));
	mkdirSync(join(dir, "reviewer"));
	writeFileSync(join(dir, "reviewer", "agent.md"), REVIEWER);
	mkdirSync(join(dir, "other"));
	writeFileSync(join(dir, "other", "agent.md"), REVIEWER);
	assert.equal(findAgent("reviewer", [dir])?.source, join(dir, "reviewer", "agent.md"));
	assert.equal(findAgent("nobody", [dir]), undefined);
	assert.equal(findAgent("../reviewer", [dir]), undefined);
	assert.throws(() => findAgent("other", [dir]), /name "reviewer" does not match its folder "other"/);
});

test("the package ships a reviewer agent", () => {
	const reviewer = findAgent("reviewer", [BUILT_IN_AGENTS]);
	assert.equal(reviewer?.name, "reviewer");
	assert.ok(reviewer?.model);
});

const PI = ["/opt/node/bin/node", "/opt/pi/dist/cli.js"];
const ENV = { PATH: "/opt/pi/bin:/usr/bin", PI_CODING_AGENT_DIR: "/home/me/.pi/agent" };

test("the launcher starts the current Pi on the file's model, thinking and tools, with the job and the task", () => {
	const agent = parseAgentFile(REVIEWER, "reviewer/agent.md");
	const launch = launchCommand(agent, "  review the last commit\nplease  ", PI, ENV);
	assert.deepEqual(launch.argv, [
		"/opt/node/bin/node",
		"/opt/pi/dist/cli.js",
		"--name",
		"reviewer",
		"--model",
		"claude-bridge/claude-opus-5-5",
		"--thinking",
		"high",
		"--tools",
		"read,grep,find,ls,bash,agent_report",
		"--append-system-prompt",
		'Run the review-change skill on the diff you are given.\n\nWhen you are done, or stuck and need the person, call agent_report once with state "done" or "stuck" and a short text saying what you found or what you need; that is how your work reaches the Pi that started you.',
		"--",
		"review the last commit\nplease",
	]);
	assert.deepEqual(launch.env, { ...ENV, [REPORT_ENV]: "reviewer" });
});

test("without a task, a model, thinking or tools, the launcher leaves Pi's own choice", () => {
	const agent: AgentDefinition = { name: "notes", description: "d", job: "Take notes.", source: "f" };
	assert.deepEqual(launchCommand(agent, "  ", PI, {}).argv, [...PI, "--name", "notes", "--append-system-prompt", `Take notes.\n\n${REPORT_LINE}`]);
	assert.deepEqual(launchCommand(agent, undefined, PI, {}).env, { [REPORT_ENV]: "notes" });
});

test("a task that looks like an option still reaches Pi as its message", () => {
	const agent: AgentDefinition = { name: "notes", description: "d", job: "j", source: "f" };
	assert.deepEqual(launchCommand(agent, "--help me", PI, {}).argv.slice(-2), ["--", "--help me"]);
});
