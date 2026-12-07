/**
 * The Herdr module's pure parts: how a pane's program is started, where a child's pane goes, and how
 * hc and herdr-app output is read. No Herdr runs here.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { childPlace } from "../extensions/herdr/child.ts";
import { failure, inFolder, listedTerminal, parseJson, withEnv } from "../extensions/herdr/herdr.ts";

test("inFolder starts the program in the folder with the variables, taking paths and values as data", (t) => {
	const folder = mkdtempSync(join(tmpdir(), "herdr test $(touch nope) '"));
	t.after(() => rmSync(folder, { recursive: true, force: true }));
	const argv = inFolder(folder, ["/bin/sh", "-c", 'printf "%s|%s" "$(pwd -P)" "$GREETING"'], { GREETING: "hi; echo $HOME" });
	const result = spawnSync(argv[0], argv.slice(1), { encoding: "utf8" });
	assert.equal(result.status, 0, result.stderr);
	assert.equal(result.stdout, `${realpathSync(folder)}|hi; echo $HOME`);
});

test("inFolder with no variables runs the program itself", () => {
	const argv = inFolder("/", ["/bin/pwd"]);
	assert.ok(!argv.includes("/usr/bin/env"));
	assert.equal(spawnSync(argv[0], argv.slice(1), { encoding: "utf8" }).stdout.trim(), "/");
});

test("withEnv adds variables through env, as data, and leaves a program with none alone", () => {
	const argv = withEnv(["/bin/sh", "-c", 'printf "%s" "$GREETING"'], { GREETING: "hi; echo $HOME" });
	assert.equal(argv[0], "/usr/bin/env");
	assert.equal(spawnSync(argv[0], argv.slice(1), { encoding: "utf8" }).stdout, "hi; echo $HOME");
	assert.deepEqual(withEnv(["pi"]), ["pi"]);
});

test("listedTerminal finds a terminal with a pane in a herdr-app ls listing, with the agents under it", () => {
	const listing = {
		spaces: [
			{ tabs: [{ terminals: [{ terminal: "t1", pane: "p1", sub_agents: [] }] }] },
			{ tabs: [{ terminals: [{ terminal: "t2", pane: "p2", sub_agents: ["t3"] }, { terminal: "t4", pane: null }] }] },
		],
	};
	assert.deepEqual(listedTerminal(listing, "t2"), { pane: "p2", sub_agents: ["t3"] });
	assert.equal(listedTerminal(listing, "t3"), undefined);
	assert.equal(listedTerminal(listing, "t4"), undefined);
	assert.equal(listedTerminal(undefined, "t1"), undefined);
});

test("parseJson reads one document, or the last of JSON lines, and nothing else", () => {
	assert.deepEqual(parseJson('{"pane":"p1"}\n'), { pane: "p1" });
	assert.deepEqual(parseJson('{"receipt":1}\n{"terminal":"t3"}\n'), { terminal: "t3" });
	assert.equal(parseJson("not json"), undefined);
});

test("failure names the error hc printed, else the output, else the exit code", () => {
	assert.equal(failure({ code: 1, stdout: '{"error":{"message":"no such pane"}}', stderr: "" }), "no such pane");
	assert.equal(failure({ code: 1, stdout: "", stderr: '{"error":"busy"}' }), "busy");
	assert.equal(failure({ code: 1, stdout: "", stderr: "  plain words \n" }), "plain words");
	assert.equal(failure({ code: 7, stdout: "", stderr: "" }), "exit 7");
});

test("childPlace puts the first child right of its parent, and the next ones below the newest child's pane", () => {
	const listing = (main: string[], ...children: { terminal: string; pane: string | null }[]) => ({
		spaces: [{ tabs: [{ terminals: [{ terminal: "t1", pane: "p1", sub_agents: main }, ...children.map((c) => ({ ...c, sub_agents: [] }))] }] }],
	});
	// The child being placed has no pane yet.
	assert.deepEqual(childPlace(listing(["t2"]), "t1", "t2"), { pane: "p1", side: "right" });
	// An agent's own helpers keep to its column: the first goes below it.
	assert.deepEqual(childPlace(listing(["t2"]), "t1", "t2", "down"), { pane: "p1", side: "down" });
	// The newest child with a pane, by terminal number: t10 started after t9; t12 has no pane, and t11 is the one being placed.
	const three = listing(["t9", "t10", "t12", "t11"], { terminal: "t9", pane: "p9" }, { terminal: "t10", pane: "p10" }, { terminal: "t12", pane: null }, { terminal: "t11", pane: "p11" });
	assert.deepEqual(childPlace(three, "t1", "t11"), { pane: "p10", side: "down" });
	assert.equal(childPlace(listing([]), "t5"), undefined);
});
