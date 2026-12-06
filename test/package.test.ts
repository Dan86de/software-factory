/**
 * The package as Pi loads it: start the real `pi` in RPC mode with only this package and ask
 * which commands it registered.
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");

interface Command {
	name: string;
	source: string;
	sourceInfo: { path: string };
}

/** Sends one RPC command to a fresh `pi` that loads only this package, and returns its response data. */
function rpc<T>(command: object): Promise<T> {
	const cwd = mkdtempSync(join(tmpdir(), "software-factory-test-"));
	const child = spawn("pi", ["--mode", "rpc", "--no-extensions", "--no-session", "-e", ROOT], {
		cwd,
		stdio: ["pipe", "pipe", "pipe"],
	});
	return new Promise((resolve, reject) => {
		let buffer = "";
		let stderr = "";
		const timer = setTimeout(() => finish(new Error(`pi did not answer within 30s. stderr: ${stderr}`)), 30_000);
		const finish = (error: Error | undefined, data?: T) => {
			clearTimeout(timer);
			child.kill("SIGTERM");
			rmSync(cwd, { recursive: true, force: true });
			if (error) reject(error);
			else resolve(data!);
		};
		child.on("error", (error) => finish(new Error(`could not start pi: ${error.message}`)));
		child.stderr.on("data", (chunk) => (stderr += chunk));
		child.stdout.on("data", (chunk) => {
			buffer += chunk;
			for (let at = buffer.indexOf("\n"); at >= 0; at = buffer.indexOf("\n")) {
				const line = buffer.slice(0, at);
				buffer = buffer.slice(at + 1);
				let record: { id?: string; type?: string; success?: boolean; error?: string; data?: T };
				try {
					record = JSON.parse(line);
				} catch {
					continue; // Startup warnings are plain text.
				}
				if (record.type !== "response" || record.id !== "1") continue;
				if (!record.success) finish(new Error(`pi refused the command: ${record.error}`));
				else finish(undefined, record.data);
			}
		});
		child.stdin.write(`${JSON.stringify({ id: "1", ...command })}\n`);
	});
}

test("Pi loads every extension in the package and each registers its command once", async () => {
	const { commands } = await rpc<{ commands: Command[] }>({ type: "get_commands" });
	const ours = commands
		.filter((command) => command.source === "extension" && command.sourceInfo.path.startsWith(ROOT))
		.map((command) => command.name)
		.sort();
	assert.deepEqual(ours, ["agent", "lab", "split"]);
});

test("a shell Pi starts finds factory-lab by name, so an agent can run a verify", async () => {
	const result = await rpc<{ output: string; exitCode: number }>({ type: "bash", command: "factory-lab --help", excludeFromContext: true });
	assert.equal(result.exitCode, 0, result.output);
	assert.match(result.output, /^factory-lab - check a product in a private Herdr lab/);
});
