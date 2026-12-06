/**
 * claude-bridge integration.
 *
 * pi-claude-bridge mirrors each pi session into a Claude Code session and keys that
 * mirror by pi session ID. A split session gets a new pi session ID, so without help
 * the bridge would re-import the whole history into a fresh, uncached Claude Code
 * session on the first turn.
 *
 * We seed the child's bridge state from the parent's. The bridge loads persisted state
 * as "dirty", so the child's first turn always forks the parent's Claude Code session
 * (forkSession + resumeSessionAt) or rewrites a suffix into a new one. It never appends
 * to the parent's transcript. If the format ever changes, the bridge rejects the file
 * and falls back to a full import, so seeding can only save work, never break a turn.
 */
import { createHash, randomUUID } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { getAgentDir } from "@earendil-works/pi-coding-agent";

const REGISTRY_KEY = Symbol.for("claude-bridge:sessionRegistry");
const FORMAT_VERSION = 1;

interface BridgeState {
	ccSessionId: string;
	cwd: string;
	model: string;
	promptDigest: string;
	digests: string[];
	uuids: (string | null)[];
	cuttable: boolean[];
}

function sessionsDir(): string {
	return join(getAgentDir(), "claude-bridge", "sessions");
}

function statePath(piSessionId: string): string {
	const hash = createHash("sha256").update(piSessionId, "utf16le").digest("hex");
	return join(sessionsDir(), `s-${hash}.json`);
}

function asBridgeState(value: unknown): BridgeState | undefined {
	if (!value || typeof value !== "object") return undefined;
	const s = value as Record<string, unknown>;
	for (const key of ["ccSessionId", "cwd", "model", "promptDigest"]) {
		if (typeof s[key] !== "string" || s[key] === "") return undefined;
	}
	const { digests, uuids, cuttable } = s;
	if (!Array.isArray(digests) || !Array.isArray(uuids) || !Array.isArray(cuttable)) return undefined;
	if (digests.length !== uuids.length || digests.length !== cuttable.length) return undefined;
	return {
		ccSessionId: s.ccSessionId as string,
		cwd: s.cwd as string,
		model: s.model as string,
		promptDigest: s.promptDigest as string,
		digests: [...(digests as string[])],
		uuids: [...(uuids as (string | null)[])],
		cuttable: [...(cuttable as boolean[])],
	};
}

/** The parent's live in-memory state wins over its persisted pointer, which lags behind. */
function readParentState(parentSessionId: string): BridgeState | undefined {
	const registry = (globalThis as Record<symbol, unknown>)[REGISTRY_KEY] as
		| { states?: Map<string, unknown> }
		| undefined;
	const live = asBridgeState(registry?.states?.get(parentSessionId));
	if (live) return live;

	const path = statePath(parentSessionId);
	if (!existsSync(path)) return undefined;
	const stored = JSON.parse(readFileSync(path, "utf8")) as Record<string, unknown>;
	if (stored.version !== FORMAT_VERSION) return undefined;
	return asBridgeState(stored);
}

export type BridgeSeedResult = { seeded: true; ccSessionId: string } | { seeded: false; reason: string };

export function seedBridgeState(parentSessionId: string, childSessionId: string): BridgeSeedResult {
	try {
		const parent = readParentState(parentSessionId);
		if (!parent) return { seeded: false, reason: "no claude-bridge state for the parent session" };

		const dir = sessionsDir();
		mkdirSync(dir, { recursive: true, mode: 0o700 });
		chmodSync(dir, 0o700);
		const tempPath = join(dir, `.${randomUUID()}.tmp`);
		writeFileSync(tempPath, JSON.stringify({ version: FORMAT_VERSION, ...parent }), { flag: "wx", mode: 0o600 });
		chmodSync(tempPath, 0o600);
		renameSync(tempPath, statePath(childSessionId));
		return { seeded: true, ccSessionId: parent.ccSessionId };
	} catch (error) {
		return { seeded: false, reason: error instanceof Error ? error.message : String(error) };
	}
}
