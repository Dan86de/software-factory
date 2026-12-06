/**
 * The real `pi` in RPC mode, loading only this package, for tests that drive the package as Pi
 * loads it: send commands, read what Pi prints back.
 */
import { type ChildProcessWithoutNullStreams, spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");

const WAIT_MS = 30_000;

type RpcRecord = { id?: string; type?: string; success?: boolean; error?: string; data?: unknown; [key: string]: unknown };

export interface PiRpc {
	/** Sends one command and resolves with its response's data; rejects when Pi refuses it. */
	send<T>(command: object): Promise<T>;
	/** Writes one record that gets no response, such as an `extension_ui_response`. */
	answer(record: object): void;
	/** Resolves with the first record from now on that `match` accepts. */
	next(match: (record: RpcRecord) => boolean): Promise<RpcRecord>;
	/** Ends Pi and removes its folder. */
	close(): void;
}

/** Starts `pi --mode rpc` with only this package and `args`, in a fresh folder, with `env` as its whole environment. */
export function startPi(env: NodeJS.ProcessEnv = process.env, args: string[] = []): PiRpc {
	const cwd = mkdtempSync(join(tmpdir(), "software-factory-test-"));
	const child: ChildProcessWithoutNullStreams = spawn("pi", ["--mode", "rpc", "--no-extensions", "--no-session", "-e", ROOT, ...args], {
		cwd,
		env,
		stdio: ["pipe", "pipe", "pipe"],
	});
	let stderr = "";
	let failed: Error | undefined;
	const waiters = new Set<{ match: (record: RpcRecord) => boolean; resolve: (record: RpcRecord) => void; reject: (error: Error) => void }>();
	const fail = (error: Error) => {
		failed = error;
		for (const waiter of waiters) waiter.reject(error);
		waiters.clear();
	};
	child.on("error", (error) => fail(new Error(`could not start pi: ${error.message}`)));
	child.on("exit", (code) => fail(new Error(`pi exited (${code}). stderr: ${stderr}`)));
	child.stderr.on("data", (chunk) => (stderr += chunk));
	let buffer = "";
	child.stdout.on("data", (chunk) => {
		buffer += chunk;
		for (let at = buffer.indexOf("\n"); at >= 0; at = buffer.indexOf("\n")) {
			const line = buffer.slice(0, at);
			buffer = buffer.slice(at + 1);
			let record: RpcRecord;
			try {
				record = JSON.parse(line);
			} catch {
				continue; // Startup warnings are plain text.
			}
			for (const waiter of waiters) {
				if (!waiter.match(record)) continue;
				waiters.delete(waiter);
				waiter.resolve(record);
			}
		}
	});

	const next = (match: (record: RpcRecord) => boolean) =>
		new Promise<RpcRecord>((resolve, reject) => {
			if (failed) return reject(failed);
			const timer = setTimeout(() => {
				waiters.delete(waiter);
				reject(new Error(`pi did not answer within ${WAIT_MS / 1000}s. stderr: ${stderr}`));
			}, WAIT_MS);
			const waiter = {
				match,
				resolve: (record: RpcRecord) => (clearTimeout(timer), resolve(record)),
				reject: (error: Error) => (clearTimeout(timer), reject(error)),
			};
			waiters.add(waiter);
		});

	let ids = 0;
	return {
		next,
		async send<T>(command: object) {
			const id = String(++ids);
			const response = next((record) => record.type === "response" && record.id === id);
			child.stdin.write(`${JSON.stringify({ id, ...command })}\n`);
			const record = await response;
			if (!record.success) throw new Error(`pi refused the command: ${record.error}`);
			return record.data as T;
		},
		answer(record: object) {
			child.stdin.write(`${JSON.stringify(record)}\n`);
		},
		close() {
			child.removeAllListeners("exit");
			child.kill("SIGTERM");
			rmSync(cwd, { recursive: true, force: true });
		},
	};
}
