/**
 * Agent files and the launcher's pi command: pure functions, no Pi or Herdr.
 */
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { type AgentDefinition, agentName, BUILT_IN_AGENTS, findAgent, isOneOffName, listAgents, oneOffAgent, parseAgentFile } from "../extensions/agent/agents.ts";
import { parseArgs } from "../extensions/agent/args.ts";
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

test("built-in and user agents are listed by name, a user agent replacing a built-in of the same name", (t) => {
	const root = mkdtempSync(join(tmpdir(), "agents-"));
	t.after(() => rmSync(root, { recursive: true, force: true }));
	const user = join(root, "user");
	const builtIn = join(root, "built-in");
	const put = (dir: string, name: string, description: string) => {
		mkdirSync(join(dir, name), { recursive: true });
		writeFileSync(join(dir, name, "agent.md"), REVIEWER.replace("name: reviewer", `name: ${name}`).replace(/^description: .*$/m, `description: ${description}`));
	};
	put(builtIn, "reviewer", "The built-in reviewer.");
	put(builtIn, "driver", "Drives the lab.");
	put(user, "reviewer", "My own reviewer.");
	put(user, "helper", "Helps.");
	mkdirSync(join(user, "empty"));
	writeFileSync(join(user, "notes.txt"), "not an agent");

	const dirs = [user, builtIn];
	const { agents, broken } = listAgents(dirs);
	assert.deepEqual(
		agents.map((agent) => [agent.name, agent.description, agent.source]),
		[
			["driver", "Drives the lab.", join(builtIn, "driver", "agent.md")],
			["helper", "Helps.", join(user, "helper", "agent.md")],
			["reviewer", "My own reviewer.", join(user, "reviewer", "agent.md")],
		],
	);
	assert.deepEqual(broken, []);
	assert.equal(findAgent("reviewer", dirs)?.description, "My own reviewer.");
	assert.equal(findAgent("driver", dirs)?.description, "Drives the lab.");
	assert.deepEqual(listAgents([join(root, "missing")]), { agents: [], broken: [] });
});

test("a broken agent file is reported, not listed, and hides the built-in of its name as /agent does", (t) => {
	const root = mkdtempSync(join(tmpdir(), "agents-"));
	t.after(() => rmSync(root, { recursive: true, force: true }));
	const user = join(root, "user");
	const builtIn = join(root, "built-in");
	mkdirSync(join(user, "reviewer"), { recursive: true });
	writeFileSync(join(user, "reviewer", "agent.md"), "no front matter");
	mkdirSync(join(builtIn, "reviewer"), { recursive: true });
	writeFileSync(join(builtIn, "reviewer", "agent.md"), REVIEWER);

	const { agents, broken } = listAgents([user, builtIn]);
	assert.deepEqual(agents, []);
	assert.equal(broken.length, 1);
	assert.match(broken[0], /user\/reviewer\/agent\.md has no front matter/);
	assert.throws(() => findAgent("reviewer", [user, builtIn]), /has no front matter/);
});

test("an agents folder that cannot be read is reported, and the other folders still listed", (t) => {
	const root = mkdtempSync(join(tmpdir(), "agents-"));
	t.after(() => rmSync(root, { recursive: true, force: true }));
	const user = join(root, "user");
	const builtIn = join(root, "built-in");
	writeFileSync(user, "a file where the folder should be");
	mkdirSync(join(builtIn, "reviewer"), { recursive: true });
	writeFileSync(join(builtIn, "reviewer", "agent.md"), REVIEWER);

	const { agents, broken } = listAgents([user, builtIn]);
	assert.deepEqual(
		agents.map((agent) => agent.name),
		["reviewer"],
	);
	assert.equal(broken.length, 1);
	assert.match(broken[0], /user cannot be read: ENOTDIR/);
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

test("a task that starts with /skill: reaches Pi unwrapped as its message, so the skill expands", () => {
	const agent = parseAgentFile(REVIEWER, "reviewer/agent.md");
	assert.deepEqual(launchCommand(agent, "/skill:review-change HEAD", PI, {}).argv.slice(-2), ["--", "/skill:review-change HEAD"]);
	const notes = oneOffAgent("Notes", undefined, []);
	assert.deepEqual(launchCommand(notes, "/skill:explore agents", PI, {}).argv.slice(-2), ["--", "/skill:explore agents"]);
});

test("a one-off agent runs on Main's model with read-only tools, its job as its first message", () => {
	const agent = oneOffAgent("Notes", "claude-bridge/claude-sonnet-5-5", [BUILT_IN_AGENTS]);
	const argv = launchCommand(agent, "List the TODOs in src.", PI, {}).argv;
	assert.deepEqual(argv.slice(0, 8), [...PI, "--name", "notes", "--model", "claude-bridge/claude-sonnet-5-5", "--tools", "read,grep,find,ls,agent_report"]);
	assert.equal(argv[8], "--append-system-prompt");
	assert.match(argv[9], /^You are notes, an agent the person started from their own Pi with a one-off job/);
	assert.ok(argv[9].endsWith(REPORT_LINE));
	assert.deepEqual(argv.slice(10), ["--", "List the TODOs in src."]);
	assert.equal(argv.includes("--thinking"), false);
	assert.equal(oneOffAgent("Notes", undefined, []).model, undefined, "no model in Main leaves Pi's default");
});

test("a one-off agent's name starts with a capital letter and becomes its hc name in lower case", () => {
	assert.equal(isOneOffName("Notes"), true);
	assert.equal(isOneOffName("notes"), false);
	assert.equal(agentName("Notes"), "notes");
	assert.equal(agentName("reviewer"), "reviewer");
	assert.equal(oneOffAgent("Dep_Check-2", undefined, []).name, "dep_check-2");
	assert.throws(() => oneOffAgent("Notes!", undefined, []), /"Notes!", must be a capital letter, then up to 31 of a-z A-Z 0-9 - _/);
	assert.throws(() => oneOffAgent(`N${"a".repeat(32)}`, undefined, []), /must be a capital letter/);
	assert.throws(() => oneOffAgent("Stop", undefined, []), /"Stop" is taken by \/agent stop/);
	assert.throws(() => oneOffAgent("notes", undefined, []), /must be a capital letter/);
	assert.throws(() => oneOffAgent("Reviewer", undefined, [BUILT_IN_AGENTS]), /"Reviewer" would take the name of the agent file .*reviewer\/agent\.md/);
});

test("--work adds write, edit and bash to the agent's tools", () => {
	const reviewer = parseAgentFile(REVIEWER, "reviewer/agent.md");
	const tools = (agent: AgentDefinition, work: boolean) => {
		const argv = launchCommand(agent, "t", PI, {}, { work }).argv;
		return argv.includes("--tools") ? argv[argv.indexOf("--tools") + 1] : undefined;
	};
	assert.equal(tools(reviewer, true), "read,grep,find,ls,bash,write,edit,agent_report");
	assert.equal(tools(oneOffAgent("Notes", undefined, []), false), "read,grep,find,ls,agent_report");
	assert.equal(tools(oneOffAgent("Notes", undefined, []), true), "read,grep,find,ls,write,edit,bash,agent_report");
	const defaults: AgentDefinition = { name: "notes", description: "d", job: "j", source: "f" };
	assert.equal(tools(defaults, true), undefined, "Pi's default tools already have them");
});

test("/agent's arguments: --work first, then the agent, then its task", () => {
	assert.deepEqual(parseArgs("reviewer  review it\nnow "), { stop: false, name: "reviewer", task: "review it\nnow", work: false });
	assert.deepEqual(parseArgs("--work Notes fix the typo"), { stop: false, name: "Notes", task: "fix the typo", work: true });
	assert.deepEqual(parseArgs("--work reviewer"), { stop: false, name: "reviewer", task: undefined, work: true });
	assert.deepEqual(parseArgs("reviewer --work fix it"), { stop: false, name: "reviewer", task: "--work fix it", work: false });
	assert.deepEqual(parseArgs("--workers do it"), { stop: false, name: "--workers", task: "do it", work: false });
	assert.deepEqual(parseArgs("stop reviewer"), { stop: true, name: "reviewer", work: false });
	assert.deepEqual(parseArgs("--work stop reviewer"), { stop: true, name: "reviewer", work: true });
	assert.equal(parseArgs("  "), undefined);
	assert.equal(parseArgs("--work"), undefined);
});
