/**
 * The project's state as a lab records it, and as `doctor` compares it later. Runs going on at the
 * same time read it at once, so it must not depend on the index lock.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { gitState } from "../extensions/lab/lab.ts";

function repo(): { root: string; git: (...args: string[]) => string } {
	const root = mkdtempSync(join(tmpdir(), "git-state-test-"));
	const git = (...args: string[]) => {
		const result = spawnSync("git", ["-C", root, "-c", "user.name=t", "-c", "user.email=t@t.invalid", "-c", "commit.gpgsign=false", ...args], { encoding: "utf8" });
		assert.equal(result.status, 0, result.stderr);
		return result.stdout.trim();
	};
	git("init", "-q");
	writeFileSync(join(root, "a.txt"), "one\n");
	git("add", "a.txt");
	git("commit", "-q", "-m", "first");
	return { root, git };
}

test("a clean project is the commit's tree", (t) => {
	const { root, git } = repo();
	t.after(() => rmSync(root, { recursive: true, force: true }));
	const state = gitState(root);
	assert.equal(state.dirty, false);
	assert.equal(state.tree, git("rev-parse", "HEAD^{tree}"));
});

test("a changed tracked file is the tree git stash would save, and the index is left alone", (t) => {
	const { root, git } = repo();
	t.after(() => rmSync(root, { recursive: true, force: true }));
	writeFileSync(join(root, "a.txt"), "two\n");
	writeFileSync(join(root, "untracked.txt"), "left out\n");
	const state = gitState(root);
	assert.equal(state.dirty, true);
	assert.equal(state.tree, git("rev-parse", `${git("stash", "create")}^{tree}`));
	assert.equal(git("diff", "--cached", "--name-only"), "");
});

test("another git holding the index lock does not make a changed project read as clean", (t) => {
	const { root, git } = repo();
	t.after(() => rmSync(root, { recursive: true, force: true }));
	writeFileSync(join(root, "a.txt"), "two\n");
	const want = git("rev-parse", `${git("stash", "create")}^{tree}`);
	writeFileSync(join(root, ".git", "index.lock"), "");
	const state = gitState(root);
	assert.equal(state.dirty, true);
	assert.equal(state.tree, want);
});
