/**
 * Open question Q5: `/agent` alone lists the agents a person can start. The built-in `driver` is
 * the lab's agent: its file's tools, `lab_*`, exist only in a Pi the lab starts with `--lab-run`,
 * so an agent `/agent` starts from it gets none of the tools its file sets (spec behaviour 2), and
 * docs/architecture.md gives it "the project's verify skill, through the lab" as its only caller.
 * The real `pi` with this package runs as Main in a private headless hc core.
 */
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { type HcCore, startCore } from "./hc-core.ts";
import { startPi } from "./pi-rpc.ts";

let core: HcCore;
let main: string;

before(() => {
	core = startCore();
	main = core.hc(["run", "--bg", "--name", "main", "--", "sleep", "600"]).address;
});

after(() => core?.stop());

test("the /agent picker does not offer the lab's driver, which only the lab can run", async () => {
	const pi = startPi({ ...core.env, HC_TERMINAL_ID: main });
	try {
		const picker = pi.next((record) => record.type === "extension_ui_request" && record.method === "select");
		// The command waits for the pick, so Pi answers the prompt only after it.
		const sent = pi.send({ type: "prompt", message: "/agent" });
		const request = await picker;
		pi.answer({ type: "extension_ui_response", id: request.id, cancelled: true });
		await sent;
		const options = request.options as string[];
		assert.ok(
			options.some((option) => option.startsWith("reviewer - ")),
			`the picker: ${options.join(" | ")}`,
		);
		assert.deepEqual(
			options.filter((option) => option.startsWith("driver - ")),
			[],
			"the picker offers the lab's driver",
		);
	} finally {
		pi.close();
	}
});
