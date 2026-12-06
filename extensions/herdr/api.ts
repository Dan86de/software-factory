/**
 * hc's own API, for what its CLI has no command for: documents, and following events as they happen.
 *
 * - `hcCall` sends one request through `hc connect`, which speaks hc's JSON-RPC over stdin/stdout.
 * - `readDoc` and `writeDoc` keep a small JSON document in the core, versioned, so a write never
 *   loses another one; every write is an event for those following documents by that name.
 * - `readScreen` reads what a terminal shows now.
 * - `followEvents` runs `hc events` and hands over each JSON line it prints: a snapshot of the
 *   terminals it follows first, then one event per change.
 *
 * Every call reaches the core the environment names, as every `hc` command does.
 * Async, so a Pi keeps drawing meanwhile. Plain Node: no Pi imports.
 */
import { spawn } from "node:child_process";
import { hcPath, parseJson } from "./herdr.ts";

const CALL_MS = 10_000;

/** The result of one hc API request, or throws with hc's message. */
export function hcCall(method: string, params: object, env: NodeJS.ProcessEnv = process.env): Promise<any> {
	const hc = hcPath();
	if (!hc) return Promise.reject(new Error("hc executable not found"));
	return new Promise((resolve, reject) => {
		const child = spawn(hc, ["connect"], { env, stdio: ["pipe", "pipe", "pipe"] });
		let stdout = "";
		let stderr = "";
		const timer = setTimeout(() => {
			child.kill();
			reject(new Error(`hc ${method} did not answer within ${CALL_MS / 1000}s`));
		}, CALL_MS);
		child.stdout.on("data", (chunk) => (stdout += chunk));
		child.stderr.on("data", (chunk) => (stderr += chunk));
		child.on("error", (error) => {
			clearTimeout(timer);
			reject(error);
		});
		child.on("close", (code) => {
			clearTimeout(timer);
			const reply = parseJson(stdout);
			if (reply && "result" in reply) return resolve(reply.result);
			const why = reply?.error?.message ?? (stderr.trim() || stdout.trim() || `exit ${code}`);
			reject(Object.assign(new Error(`hc ${method}: ${why}`), { kind: reply?.error?.data?.kind }));
		});
		child.stdin.end(`${JSON.stringify({ jsonrpc: "2.0", id: 1, method, params })}\n`);
	});
}

/** A document's value and version: null and 0 for a name never written. */
export interface Doc {
	value: unknown;
	version: number;
}

export async function readDoc(name: string, env?: NodeJS.ProcessEnv): Promise<Doc> {
	const result = await hcCall("doc.get", { name }, env);
	return { value: result?.value ?? null, version: Number(result?.version ?? 0) };
}

/** Sets the document `name` to `value`, whatever its version; returns the version it now has. */
export async function writeDoc(name: string, value: unknown, env?: NodeJS.ProcessEnv): Promise<number> {
	for (let attempt = 1; ; attempt++) {
		const { version } = await readDoc(name, env);
		try {
			return Number((await hcCall("doc.set", { name, value, version }, env))?.version);
		} catch (error) {
			// Another write got in between: read the new version and write again.
			if ((error as { kind?: string }).kind !== "conflict" || attempt === 3) throw error;
		}
	}
}

/** What `terminal` shows on its screen now, without the history above it. */
export async function readScreen(terminal: string, env?: NodeJS.ProcessEnv): Promise<string> {
	const result = await hcCall("terminal.read", { terminal }, env);
	return typeof result?.text === "string" ? result.text : "";
}

export interface Following {
	/** Ends `hc events`; `onEnd` is not called for it. */
	stop(): void;
}

/**
 * Runs `hc events --json <args>` and calls `onRecord` with each line it prints, parsed. `onEnd`
 * gets why it ended when it ends on its own, as it does when the core stops.
 */
export function followEvents(args: string[], onRecord: (record: any) => void, onEnd: (why: string) => void, env: NodeJS.ProcessEnv = process.env): Following {
	const hc = hcPath();
	if (!hc) {
		onEnd("hc executable not found");
		return { stop() {} };
	}
	let stopped = false;
	const child = spawn(hc, ["events", "--json", ...args], { env, stdio: ["ignore", "pipe", "pipe"] });
	let buffer = "";
	let stderr = "";
	child.stdout.setEncoding("utf8");
	child.stdout.on("data", (chunk: string) => {
		buffer += chunk;
		for (let at = buffer.indexOf("\n"); at >= 0; at = buffer.indexOf("\n")) {
			const line = buffer.slice(0, at).trim();
			buffer = buffer.slice(at + 1);
			if (!line) continue;
			let record: unknown;
			try {
				record = JSON.parse(line);
			} catch {
				continue;
			}
			if (!stopped) onRecord(record);
		}
	});
	child.stderr.on("data", (chunk) => (stderr += chunk));
	child.on("error", (error) => {
		if (!stopped) onEnd(error.message);
		stopped = true;
	});
	child.on("close", (code) => {
		if (!stopped) onEnd(stderr.trim() || `hc events exited (${code})`);
		stopped = true;
	});
	return {
		stop() {
			stopped = true;
			child.kill();
		},
	};
}
