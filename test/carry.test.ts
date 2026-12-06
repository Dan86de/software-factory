import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { type CarriedPackages, carryProject } from "../extensions/lab/lab.ts";

function project(manifest: object): string {
	const root = mkdtempSync(join(tmpdir(), "carry-test-"));
	writeFileSync(join(root, "package.json"), JSON.stringify(manifest));
	return root;
}

const installed = (): CarriedPackages => ({
	entries: ["/pi/npm/pi-claude-bridge", "/github/software-factory"],
	names: ["pi-claude-bridge", "software-factory"],
	skipped: [],
});

test("a project that is a Pi package runs from its copy, in place of the installed one", () => {
	const root = project({ name: "software-factory", pi: { extensions: ["./x.ts"] } });
	const carried = installed();
	assert.equal(carryProject(carried, root, "/lab/copy"), "software-factory");
	assert.deepEqual(carried.entries, ["/pi/npm/pi-claude-bridge", "/lab/copy"]);
	rmSync(root, { recursive: true });
});

test("a Pi package that is not installed is still loaded from its copy", () => {
	const root = project({ name: "new-pkg", keywords: ["pi-package"] });
	const carried = installed();
	assert.equal(carryProject(carried, root, "/lab/copy"), "new-pkg");
	assert.deepEqual(carried.entries, ["/pi/npm/pi-claude-bridge", "/github/software-factory", "/lab/copy"]);
	rmSync(root, { recursive: true });
});

test("any other project leaves the installed packages as they are", () => {
	const root = project({ name: "web-app", scripts: {} });
	const carried = installed();
	assert.equal(carryProject(carried, root, "/lab/copy"), undefined);
	assert.deepEqual(carried, installed());
	rmSync(root, { recursive: true });
});
