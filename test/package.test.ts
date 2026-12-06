/**
 * The package as Pi loads it: start the real `pi` in RPC mode with only this package and ask
 * which commands it registered.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { ROOT, startPi } from "./pi-rpc.ts";

interface Command {
	name: string;
	source: string;
	sourceInfo: { path: string };
}

/** Sends one RPC command to a fresh `pi` that loads only this package, and returns its response data. */
async function rpc<T>(command: object): Promise<T> {
	const pi = startPi();
	try {
		return await pi.send<T>(command);
	} finally {
		pi.close();
	}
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
