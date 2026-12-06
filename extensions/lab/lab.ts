/**
 * The lab itself: a private Herdr and Pi, and what a lab agent may do in it.
 *
 * A lab is:
 * - "Herdr Lab": a renamed, re-signed copy of Herdr.app (its own bundle ID, so macOS keeps its
 *   windows, defaults and dock icon apart from your Herdr), on its own core (HC_SESSION=<id>,
 *   state under /tmp/pi-lab/<id>) and its own app home.
 * - A scratch Pi profile: auth.json and models.json are links to yours (one set of logins, so a
 *   token refresh in the lab never invalidates the one you use), a snapshot of your global
 *   extensions, and this conversation's model as the default.
 * - A fresh copy of the project's tracked files (working-tree contents), committed once.
 *
 * Every hc and herdr-app call runs with labEnv(), which removes every variable naming your own
 * core, window or Pi profile. Nothing here addresses your everyday Herdr.
 */
import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import {
	appendFileSync,
	chmodSync,
	copyFileSync,
	cpSync,
	existsSync,
	lstatSync,
	mkdirSync,
	readdirSync,
	readFileSync,
	readlinkSync,
	realpathSync,
	rmdirSync,
	renameSync,
	rmSync,
	statSync,
	symlinkSync,
	writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { basename, delimiter, dirname, join, relative } from "node:path";
import type { DriverOutcome, Plan } from "./checks.ts";

export const LAB_HOME = join(homedir(), ".lab");
const ID_RE = /^lab-[0-9a-f]{6}$/;
const MAC = process.platform === "darwin";
const BUNDLE_ID = "dev.herdr.lab";
const APP_NAME = "Herdr Lab";
/** macOS caps a Unix socket path at 103 bytes; the core's socket lives under this short root. */
const STATE_ROOT = "/tmp/pi-lab";
/** Herdr's update and telemetry endpoints point here, so the lab copy never updates itself or the shared core. */
const NOWHERE = "http://127.0.0.1:9";
const SCREEN_LINES = 40;

// ---------- run records ----------

/** A pane the lab knows by name: P1, P2… for panes the lab agent opened. */
export interface LabPane {
	name: string;
	terminal: string;
	pane?: string;
}

/** The project as the lab copied it. */
export interface GitState {
	commit: string;
	branch: string;
	/** Whether tracked files differed from the commit; the lab copies them as they were. */
	dirty: boolean;
	/** The tree of tracked files as copied: `doctor` compares it with the project now. */
	tree: string;
}

export interface RunRecord {
	id: string;
	/** The run's name in the project: a timestamp, then the lab's random characters. */
	run: string;
	/** Where the run's evidence goes: <project>/.scratch/verify/<run>. It outlives the lab. */
	folder: string;
	plan: Plan;
	git: GitState;
	project: string;
	copy: string;
	startDir: string;
	model: string;
	thinking: string;
	/** The program that runs Pi in lab panes and for the lab agent. */
	pi: string[];
	/** Extensions the lab agent loads beside its tools: the bridge when the model runs through it. */
	driverExtensions: string[];
	ownerPid: number;
	created: string;
	app?: { bin: string; bundle?: string; version: string };
	appPid?: number;
	names: Record<string, string>;
	paneCount: number;
	shots: string[];
	/** Set when the lab agent reports. */
	outcome?: DriverOutcome;
}

export const isLabId = (id: string) => ID_RE.test(id);
export const runDir = (id: string) => join(LAB_HOME, id);
const stateDir = (id: string) => join(STATE_ROOT, id);
const runFile = (id: string) => join(runDir(id), "run.json");
const logFile = (id: string) => join(runDir(id), "log.jsonl");
const socketPath = (id: string) => join(stateDir(id), "herdr-core", id, `${id}.sock`);
export const coreUp = (id: string) => existsSync(socketPath(id));

export function readRun(id: string): RunRecord | undefined {
	try {
		return JSON.parse(readFileSync(runFile(id), "utf8")) as RunRecord;
	} catch {
		return undefined;
	}
}

export function updateRun(id: string, patch: Partial<RunRecord>): RunRecord {
	const next = { ...readRun(id)!, ...patch };
	const temp = `${runFile(id)}.${process.pid}.tmp`;
	writeFileSync(temp, `${JSON.stringify(next, null, 2)}\n`);
	renameSync(temp, runFile(id));
	return next;
}

/** Labs on this computer, newest first. */
export function listLabs(): RunRecord[] {
	if (!existsSync(LAB_HOME)) return [];
	return readdirSync(LAB_HOME)
		.filter(isLabId)
		.map((id) => readRun(id) ?? ({ id, created: "" } as RunRecord))
		.sort((a, b) => b.created.localeCompare(a.created));
}

// ---------- the log: what was typed, pressed and seen ----------

export type LogEntry =
	| { kind: "open"; at: string; pane: string; program: string; screens: string }
	| { kind: "type"; at: string; pane: string; text: string; enter: boolean; screens: string }
	| { kind: "keys"; at: string; pane: string; keys: string[]; screens: string }
	| { kind: "read"; at: string; screens: string }
	| { kind: "shot"; at: string; n: number; file: string }
	| { kind: "close"; at: string; pane: string; screens: string }
	| { kind: "check"; at: string; n: number }
	| { kind: "note"; at: string; text: string };

/** Distributes Omit over the union, so each entry keeps its own fields. */
type NewEntry = LogEntry extends infer E ? (E extends LogEntry ? Omit<E, "at"> : never) : never;

function log(id: string, entry: NewEntry): void {
	appendFileSync(logFile(id), `${JSON.stringify({ ...entry, at: new Date().toISOString() })}\n`);
}

export function readLog(id: string): LogEntry[] {
	if (!existsSync(logFile(id))) return [];
	return readFileSync(logFile(id), "utf8")
		.split("\n")
		.filter(Boolean)
		.map((line) => JSON.parse(line) as LogEntry);
}

/** Collapse whitespace so a quote matches across wrapped and padded screen rows. */
const flat = (text: string) => text.replace(/\s+/g, " ").trim();

/** Whether the lab captured this text on some screen: the only evidence a finding may quote. */
export function wasCaptured(id: string, quote: string): boolean {
	const want = flat(quote);
	if (!want) return false;
	return readLog(id).some((entry) => "screens" in entry && flat(entry.screens).includes(want));
}

// ---------- environment ----------

export function findExecutable(name: string, extra: string[] = []): string | undefined {
	const fromPath = (process.env.PATH ?? "").split(delimiter).filter(Boolean).map((dir) => join(dir, name));
	return [...fromPath, ...extra].find((candidate) => {
		try {
			return statSync(candidate).isFile();
		} catch {
			return false;
		}
	});
}

export const hcPath = () => findExecutable("hc", [join(homedir(), ".local", "bin", "hc")]);

/** The caller's environment without anything that names another Herdr core, window or Pi profile, plus the lab's own. */
export function labEnv(id: string): Record<string, string> {
	const env: Record<string, string> = {};
	for (const [key, value] of Object.entries(process.env)) {
		if (value === undefined || key === "TMUX") continue;
		if (/^(HC_|HERDR_|XDG_(STATE|CONFIG|RUNTIME)_)/.test(key)) continue;
		// Pi's session markers belong to this conversation; the managed-install root is not a profile.
		if (key.startsWith("PI_") && key !== "PI_MANAGED_INSTALL_ROOT") continue;
		env[key] = value;
	}
	const hc = hcPath();
	const path = env.PATH ?? "";
	if (hc && !path.split(delimiter).includes(dirname(hc))) env.PATH = [dirname(hc), path].filter(Boolean).join(delimiter);
	return {
		...env,
		HC_SESSION: id,
		XDG_STATE_HOME: stateDir(id),
		XDG_CONFIG_HOME: join(runDir(id), "config"),
		HERDR_APP_HOME: join(runDir(id), "app"),
		HERDR_APP_NO_SOUND: "1",
		HERDR_RELEASES_URL: NOWHERE,
		HERDR_TELEMETRY_URL: NOWHERE,
		HERDR_FEEDBACK_URL: NOWHERE,
		...(MAC ? {} : { HERDR_APP_ID: "herdr-lab" }),
		PI_CODING_AGENT_DIR: join(runDir(id), "pi"),
		PI_SKIP_VERSION_CHECK: "1",
		PI_LAB_RUN: id,
	};
}

interface RunOptions {
	timeout?: number;
	check?: boolean;
	cwd?: string;
}

function run(id: string | undefined, cmd: string, args: string[], { timeout = 30_000, check = true, cwd }: RunOptions = {}) {
	const result = spawnSync(cmd, args, {
		env: id ? labEnv(id) : process.env,
		encoding: "utf8",
		timeout,
		cwd: cwd ?? homedir(),
		maxBuffer: 64 << 20,
	});
	if (check && (result.error || result.status !== 0)) {
		const why = (result.error?.message || result.stderr || result.stdout || `exit ${result.status}`).trim();
		throw new Error(`${basename(cmd)} ${args.slice(0, 2).join(" ")}: ${why.slice(0, 500)}`);
	}
	return result.stdout ?? "";
}

/** hc and herdr-app print one JSON document, or JSON lines (a receipt, then the result): take the last. */
function parseJson(text: string): any {
	const trimmed = text.trim();
	try {
		return JSON.parse(trimmed);
	} catch {
		try {
			return JSON.parse(trimmed.split("\n").filter(Boolean).at(-1) ?? "");
		} catch {
			return undefined;
		}
	}
}

const hc = (id: string, args: string[], options?: RunOptions) => run(id, hcPath() ?? "hc", args, options);
function app(id: string, args: string[], options?: RunOptions) {
	const bin = readRun(id)?.app?.bin;
	if (!bin) throw new Error(`${id} has no Herdr Lab window`);
	return run(id, bin, args, options);
}
const appJson = (id: string, args: string[], options?: RunOptions) => parseJson(app(id, args, options));

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function until<T>(test: () => T | undefined | false, seconds: number, what: string): Promise<T> {
	const end = Date.now() + seconds * 1000;
	for (;;) {
		const value = test();
		if (value) return value;
		if (Date.now() > end) throw new Error(`timed out after ${seconds}s waiting for ${what}`);
		await sleep(300);
	}
}

// ---------- Herdr Lab, the app copy ----------

export function sourceApp(): string {
	const candidates = MAC ? [join(homedir(), "Applications", "Herdr.app"), "/Applications/Herdr.app"] : [];
	const found = candidates.find((candidate) => existsSync(candidate));
	if (found) return found;
	const cli = findExecutable("herdr-app", [join(homedir(), ".local", "bin", "herdr-app")]);
	if (!cli) throw new Error("the Herdr desktop app was not found (Herdr.app, or herdr-app on PATH)");
	if (!MAC) return cli;
	const real = realpathSync(cli);
	const at = real.indexOf(".app/");
	if (at < 0) throw new Error(`herdr-app at ${cli} is not inside an app bundle`);
	return real.slice(0, at + 4);
}

const plist = (file: string, key: string) =>
	run(undefined, "/usr/libexec/PlistBuddy", ["-c", `Print :${key}`, file]).trim();

/** The Herdr the lab copies, and its version. Throws when there is none. */
export function herdrApp(): { path: string; version: string } {
	const path = sourceApp();
	const version = MAC ? plist(join(path, "Contents", "Info.plist"), "CFBundleShortVersionString") : run(undefined, path, ["--version"]).trim();
	return { path, version };
}

/**
 * The cached Herdr Lab copy for the installed Herdr version. It must not be named Herdr.app:
 * Herdr points ~/.local/bin/herdr-app at any Herdr.app it starts from.
 */
function labApp(): { bin: string; bundle?: string; version: string } {
	const source = sourceApp();
	if (!MAC) return { bin: source, version: run(undefined, source, ["--version"]).trim() };
	const info = join(source, "Contents", "Info.plist");
	const version = plist(info, "CFBundleShortVersionString");
	const exe = plist(info, "CFBundleExecutable");
	const folder = join(LAB_HOME, "app", version);
	const bundle = join(folder, `${APP_NAME}.app`);
	const bin = join(bundle, "Contents", "MacOS", exe);
	if (existsSync(join(folder, ".ready"))) return { bin, bundle, version };

	// Build beside it and move it in, so two labs starting at once never see half a copy.
	const temp = join(LAB_HOME, "app", `.${version}-${process.pid}`);
	rmSync(temp, { recursive: true, force: true });
	mkdirSync(temp, { recursive: true });
	const tempBundle = join(temp, `${APP_NAME}.app`);
	run(undefined, "/usr/bin/ditto", [source, tempBundle], { timeout: 180_000 });
	const copyInfo = join(tempBundle, "Contents", "Info.plist");
	for (const [key, value] of [
		["CFBundleIdentifier", BUNDLE_ID],
		["CFBundleName", APP_NAME],
		["CFBundleDisplayName", APP_NAME],
	]) {
		const has = spawnSync("/usr/libexec/PlistBuddy", ["-c", `Print :${key}`, copyInfo]).status === 0;
		run(undefined, "/usr/libexec/PlistBuddy", ["-c", `${has ? "Set" : "Add"} :${key} ${has ? "" : "string "}${value}`, copyInfo]);
	}
	// The edited Info.plist breaks the original signature: sign the copy for this Mac only.
	run(undefined, "/usr/bin/codesign", ["--force", "--deep", "--sign", "-", tempBundle], { timeout: 180_000 });
	writeFileSync(join(temp, ".ready"), `${JSON.stringify({ source, version, bundleId: BUNDLE_ID })}\n`);
	rmSync(folder, { recursive: true, force: true });
	try {
		renameSync(temp, folder);
	} catch {
		rmSync(temp, { recursive: true, force: true }); // another lab finished first
	}
	return { bin, bundle, version };
}

/** The lab's app home: your look and keys, the lab's core, no welcome, sounds, telemetry or update notes. */
function writeAppHome(home: string, hcBin: string): void {
	const daily = join(homedir(), ".config", "herdr-app");
	mkdirSync(home, { recursive: true });
	let settings: Record<string, unknown> = {};
	try {
		settings = JSON.parse(readFileSync(join(daily, "settings.json"), "utf8"));
	} catch {}
	const { wsl: _wsl, ...look } = settings;
	writeFileSync(
		join(home, "settings.json"),
		`${JSON.stringify({ ...look, core: hcBin, telemetry: false, sounds: { enabled: false } }, null, 2)}\n`,
	);
	writeFileSync(join(home, "shared.json"), `${JSON.stringify({ "frame.welcomed": "skipped" })}\n`);
	for (const name of ["keys.json", "update-notes.json"]) {
		if (existsSync(join(daily, name))) copyFileSync(join(daily, name), join(home, name));
	}
	if (existsSync(join(daily, "themes"))) cpSync(join(daily, "themes"), join(home, "themes"), { recursive: true });
}

// ---------- the Pi profile and the project copy ----------

export const dailyAgentDir = () => process.env.PI_CODING_AGENT_DIR || join(homedir(), ".pi", "agent");

export const readJson = (file: string): Record<string, any> => {
	try {
		return JSON.parse(readFileSync(file, "utf8"));
	} catch {
		return {};
	}
};

/** Your Pi packages and what the lab loads of them: installed folders, never installed again. */
export interface CarriedPackages {
	/** Entries for the lab profile's settings.json "packages", as local paths. */
	entries: unknown[];
	/** Each entry's package name from its package.json, in the same order. */
	names: (string | undefined)[];
	/** pi-claude-bridge's extension file, when it is installed. */
	bridge?: string;
	/** Package sources the lab could not find installed. */
	skipped: string[];
}

/** Where a package source from settings.json is installed for this agent dir, if it is. */
function installedPackage(daily: string, source: string): string | undefined {
	let folder: string | undefined;
	if (source.startsWith("npm:")) {
		const spec = source.slice(4);
		const at = spec.indexOf("@", spec.startsWith("@") ? 1 : 0);
		folder = join(daily, "npm", "node_modules", at > 0 ? spec.slice(0, at) : spec);
	} else if (source.startsWith("git:")) {
		folder = join(daily, "git", source.slice(4).replace(/@[^/@]*$/, ""));
	} else {
		folder = source.startsWith("/") ? source : join(daily, source);
	}
	return existsSync(folder) ? folder : undefined;
}

/**
 * Your packages as local paths: a local package is loaded where it is, without installing or
 * changing it, so the lab runs what you run and never touches your install.
 */
export function carriedPackages(): CarriedPackages {
	const daily = dailyAgentDir();
	const carried: CarriedPackages = { entries: [], names: [], skipped: [] };
	for (const entry of (readJson(join(daily, "settings.json")).packages ?? []) as unknown[]) {
		// settings.json is a trust boundary: an entry is a source string or an object with one.
		const source = typeof entry === "string" ? entry : (entry as { source?: unknown })?.source;
		if (typeof source !== "string") continue;
		const folder = installedPackage(daily, source);
		if (!folder) {
			carried.skipped.push(source);
			continue;
		}
		carried.entries.push(typeof entry === "string" ? folder : { ...(entry as object), source: folder });
		const manifest = readJson(join(folder, "package.json"));
		carried.names.push(typeof manifest.name === "string" ? manifest.name : undefined);
		const main = manifest.pi?.extensions?.[0];
		if (manifest.name === "pi-claude-bridge" && typeof main === "string") carried.bridge = join(folder, main);
	}
	return carried;
}

/**
 * When the project is itself a Pi package, the lab runs the copy: the code being checked, not
 * the installed version, which may be another checkout. An installed package of the same name
 * is left out, so its commands are not registered twice. Returns the package's name, if it is one.
 */
export function carryProject(carried: CarriedPackages, root: string, copy: string): string | undefined {
	const manifest = readJson(join(root, "package.json"));
	const isPackage = typeof manifest.pi === "object" || (Array.isArray(manifest.keywords) && manifest.keywords.includes("pi-package"));
	if (!isPackage || typeof manifest.name !== "string") return undefined;
	const keep = carried.names.map((name) => name !== manifest.name);
	carried.entries = [...carried.entries.filter((_, i) => keep[i]), copy];
	carried.names = [...carried.names.filter((_, i) => keep[i]), manifest.name];
	return manifest.name;
}

/**
 * The model the lab runs: with pi-claude-bridge installed, Anthropic models go through it
 * (Claude Code and your Claude subscription), as claude-bridge/<same id>.
 */
export function labModel(model: string, carried: CarriedPackages): string {
	const [provider, ...id] = model.split("/");
	return provider === "anthropic" && carried.bridge ? `claude-bridge/${id.join("/")}` : model;
}

/** A scratch Pi profile linked to your model logins, with your extensions and packages, and this model as default. */
function writeProfile(dir: string, model: string, thinking: string, carried: CarriedPackages): void {
	const daily = dailyAgentDir();
	mkdirSync(dir, { recursive: true, mode: 0o700 });
	// Links, not copies: Pi locks the resolved file, so both profiles share one set of tokens.
	for (const name of ["auth.json", "models.json"]) {
		if (existsSync(join(daily, name))) symlinkSync(join(daily, name), join(dir, name));
	}
	// The bridge reads its options from the agent dir; its login is Claude Code's own, shared through HOME.
	if (existsSync(join(daily, "claude-bridge.json"))) copyFileSync(join(daily, "claude-bridge.json"), join(dir, "claude-bridge.json"));
	const settings = readJson(join(daily, "settings.json"));
	const keep = ["lastChangelogVersion", "warnings", "theme", "modelThinkingLevels", "enabledModels"];
	const [provider, ...rest] = model.split("/");
	const profile = {
		...Object.fromEntries(keep.filter((key) => key in settings).map((key) => [key, settings[key]])),
		defaultProvider: provider,
		defaultModel: rest.join("/"),
		defaultThinkingLevel: thinking,
		// The copy is your own project: its .pi extensions and settings are what the lab tries.
		defaultProjectTrust: "always",
		quietStartup: true,
		enableInstallTelemetry: false,
		...(carried.entries.length ? { packages: carried.entries } : {}),
	};
	writeFileSync(join(dir, "settings.json"), `${JSON.stringify(profile, null, 2)}\n`);
	if (existsSync(join(daily, "extensions"))) cpSync(join(daily, "extensions"), join(dir, "extensions"), { recursive: true });
}

function rmdirIfEmpty(folder: string): void {
	try {
		rmdirSync(folder);
	} catch {} // not empty, or already gone
}

/** Local time as 20261206-123456: run names sort by when they started. */
function stamp(date: Date): string {
	const two = (n: number) => String(n).padStart(2, "0");
	return `${date.getFullYear()}${two(date.getMonth() + 1)}${two(date.getDate())}-${two(date.getHours())}${two(date.getMinutes())}${two(date.getSeconds())}`;
}

/**
 * The commit, the branch, whether tracked files differ from the commit, and the tree of tracked
 * files as they are now. Read-only: `git stash create` writes a dangling commit object and
 * changes no ref, index or file.
 */
export function gitState(root: string): GitState {
	const git = (...args: string[]) => {
		const result = spawnSync("git", ["-C", root, ...args], { encoding: "utf8" });
		return result.status === 0 ? result.stdout.trim() : "";
	};
	const commit = git("rev-parse", "HEAD") || "no commit yet";
	const branch = git("symbolic-ref", "--short", "-q", "HEAD") || "detached";
	const stash = git("stash", "create");
	const tree = git("rev-parse", `${stash || "HEAD"}^{tree}`);
	return { commit, branch, dirty: Boolean(stash), tree };
}

/** The Git project around cwd: its root, and where cwd sits inside it. */
export function projectOf(cwd: string): { root: string; sub: string } {
	const result = spawnSync("git", ["-C", cwd, "rev-parse", "--show-toplevel"], { encoding: "utf8" });
	if (result.status !== 0) throw new Error(`${cwd} is not in a Git project: the lab copies a project's tracked files`);
	const root = result.stdout.trim();
	return { root, sub: relative(root, cwd) };
}

/** Copy the tracked files as they are in the working tree, then commit them once. */
function copyProject(root: string, dest: string): number {
	const listed = spawnSync("git", ["-C", root, "ls-files", "-z"], { encoding: "utf8", maxBuffer: 256 << 20 });
	if (listed.status !== 0) throw new Error(`git ls-files failed in ${root}: ${listed.stderr.trim()}`);
	let copied = 0;
	for (const file of listed.stdout.split("\0").filter(Boolean)) {
		const from = join(root, file);
		const to = join(dest, file);
		let stat: ReturnType<typeof lstatSync>;
		try {
			stat = lstatSync(from);
		} catch {
			continue; // deleted in the working tree
		}
		if (!stat.isFile() && !stat.isSymbolicLink()) continue; // submodules
		mkdirSync(dirname(to), { recursive: true });
		if (stat.isSymbolicLink()) symlinkSync(readlinkSync(from), to);
		else {
			copyFileSync(from, to);
			chmodSync(to, stat.mode & 0o777);
		}
		copied++;
	}
	mkdirSync(dest, { recursive: true });
	const git = (...args: string[]) => spawnSync("git", args, { cwd: dest, encoding: "utf8" });
	git("init", "-q");
	git("add", "-A");
	git(
		"-c", "user.name=Herdr Lab", "-c", "user.email=lab@herdr.invalid", "-c", "commit.gpgsign=false", "-c", "core.hooksPath=/dev/null",
		"commit", "-q", "--no-verify", "-m", "Lab copy",
	);
	return copied;
}

// ---------- start and stop ----------

export interface StartOptions {
	cwd: string;
	plan: Plan;
	model: string;
	thinking: string;
	behind: boolean;
	/** The program that runs Pi, e.g. [node, cli.js]: lab panes and the lab agent run the same Pi. */
	pi: string[];
}

/** Steps 1 and 2: the private Herdr, the Pi profile and the project copy, with one shell pane, P1. */
export async function startLab(options: StartOptions, progress: (step: string) => void): Promise<RunRecord> {
	if (!MAC && process.platform !== "linux") throw new Error("the lab needs macOS or Linux");
	const hcBin = hcPath();
	if (!hcBin) throw new Error("hc (herdr-core) is not installed: the lab drives Herdr through it");
	const { root, sub } = projectOf(options.cwd);
	const carried = carriedPackages();
	const model = labModel(options.model, carried);

	const random = randomBytes(3).toString("hex");
	const id = `lab-${random}`;
	const created = new Date();
	const run = `${stamp(created)}-${random}`;
	const folder = join(root, ".scratch", "verify", run);
	const git = gitState(root);
	const dir = runDir(id);
	const name = basename(root).replace(/[^\w.-]+/g, "-").replace(/^\.+/, "") || "project";
	const copy = join(dir, name);
	mkdirSync(join(dir, "config", "herdr-core"), { recursive: true });
	mkdirSync(join(dir, "logs"), { recursive: true });
	mkdirSync(stateDir(id), { recursive: true, mode: 0o700 });
	const record: RunRecord = {
		id,
		run,
		folder,
		plan: options.plan,
		git,
		project: root,
		copy,
		startDir: join(copy, sub),
		model,
		thinking: options.thinking,
		pi: options.pi,
		driverExtensions: model.startsWith("claude-bridge/") && carried.bridge ? [carried.bridge] : [],
		ownerPid: process.pid,
		created: created.toISOString(),
		names: {},
		paneCount: 0,
		shots: [],
	};
	writeFileSync(runFile(id), `${JSON.stringify(record, null, 2)}\n`);
	mkdirSync(folder, { recursive: true });

	try {
		progress("copying the project");
		const copied = copyProject(root, copy);
		log(id, { kind: "note", text: `copied ${copied} tracked files of ${root} to ${copy}` });
		const own = carryProject(carried, root, copy);
		if (own) log(id, { kind: "note", text: `this project is the Pi package ${own}: the lab's Pi loads the copy, not the installed version` });
		writeProfile(join(dir, "pi"), model, options.thinking, carried);
		if (model !== options.model) log(id, { kind: "note", text: `${options.model} runs as ${model}: Anthropic models go through pi-claude-bridge` });
		if (carried.skipped.length) log(id, { kind: "note", text: `not carried (not installed where Pi keeps packages): ${carried.skipped.join(", ")}` });
		// hc types nothing on its own: no notes or tags appear in what the lab reads.
		writeFileSync(join(dir, "config", "herdr-core", "config.toml"), "notes = false\n");

		progress("preparing Herdr Lab");
		const appCopy = labApp();
		updateRun(id, { app: appCopy });
		// An explicit start hands the lab's environment (its Pi profile) to every lab terminal.
		hc(id, ["server", "start"], { timeout: 30_000 });
		writeAppHome(join(dir, "app"), hcBin);

		progress("opening the Herdr Lab window");
		await openWindow(id, appCopy, options.behind);

		progress("opening the first pane");
		const space = appJson(id, ["do", "space.new", JSON.stringify({ machine: "", name: `Lab · ${name}`, folder: join(copy, sub) })], { timeout: 20_000 });
		if (typeof space?.terminal !== "string") throw new Error(`Herdr Lab did not open a pane: ${JSON.stringify(space)}`);
		updateRun(id, { names: { [space.terminal]: "P1" }, paneCount: 1 });
		await until(() => /\S/.test(screen(id, space.terminal)), 30, "P1 to show its prompt");
		await settle(id);
		log(id, { kind: "open", pane: "P1", program: "shell", screens: screens(id) });
		return readRun(id)!;
	} catch (error) {
		await stopLab(id).catch(() => {});
		rmdirIfEmpty(folder);
		throw error;
	}
}

async function openWindow(id: string, appCopy: { bin: string; bundle?: string }, behind: boolean): Promise<void> {
	const env = labEnv(id);
	const logPath = join(runDir(id), "logs", "app.log");
	if (appCopy.bundle) {
		// open must run with the lab's environment too: it hands its own to the app.
		const pass = ["HC_SESSION", "XDG_STATE_HOME", "XDG_CONFIG_HOME", "HERDR_APP_HOME", "HERDR_APP_NO_SOUND", "HERDR_RELEASES_URL", "HERDR_TELEMETRY_URL", "HERDR_FEEDBACK_URL", "PI_CODING_AGENT_DIR", "PI_SKIP_VERSION_CHECK", "PI_LAB_RUN", "PATH"];
		run(id, "/usr/bin/open", [
			"-n",
			...(behind ? ["-g"] : []),
			"-a",
			appCopy.bundle,
			...pass.flatMap((key) => ["--env", `${key}=${env[key]}`]),
			"--stdout", logPath,
			"--stderr", logPath,
		]);
	} else {
		run(id, "/bin/sh", ["-c", 'nohup "$0" >>"$1" 2>&1 </dev/null &', appCopy.bin, logPath]);
	}
	// A freshly signed copy is verified by macOS on its first start, which can take a while.
	await until(() => parseJson(app(id, ["status"], { check: false, timeout: 5_000 })), 120, "the Herdr Lab window");
	updateRun(id, { appPid: findAppPid(id) });
}

/** The Herdr Lab process whose app home is this lab's. */
function findAppPid(id: string): number | undefined {
	const home = `HERDR_APP_HOME=${join(runDir(id), "app")}`;
	const all = spawnSync("/bin/ps", ["-axww", "-o", "pid=,command="], { encoding: "utf8" }).stdout ?? "";
	for (const line of all.split("\n")) {
		const match = /^\s*(\d+)\s+(.*)$/.exec(line);
		if (!match || !(match[2].includes(`${APP_NAME}.app`) || match[2].includes("herdr-app"))) continue;
		const withEnv = spawnSync("/bin/ps", ["eww", "-p", match[1], "-o", "command="], { encoding: "utf8" }).stdout ?? "";
		if (withEnv.includes(home)) return Number(match[1]);
	}
	return undefined;
}

const alive = (pid: number) => {
	try {
		process.kill(pid, 0);
		return true;
	} catch {
		return false;
	}
};

/** Step 5: close that window, stop that core, delete the scratch copy. Nothing else is signaled. */
export async function stopLab(id: string): Promise<string[]> {
	if (!isLabId(id)) throw new Error(`not a lab: ${id}`);
	const record = readRun(id);
	const done: string[] = [];
	const pid = record?.appPid ?? (record?.app ? findAppPid(id) : undefined);
	if (record?.app && pid && alive(pid)) {
		app(id, ["do", "app.quit"], { check: false, timeout: 5_000 });
		for (let i = 0; i < 40 && alive(pid); i++) await sleep(200);
		// Only a process that is still this lab's window gets a signal.
		if (alive(pid) && findAppPid(id) === pid) process.kill(pid, "SIGTERM");
		done.push("window closed");
	}
	if (coreUp(id)) {
		hc(id, ["server", "stop"], { check: false, timeout: 20_000 });
		for (let i = 0; i < 50 && coreUp(id); i++) await sleep(100);
		done.push(coreUp(id) ? "core did NOT stop" : "core stopped");
	}
	rmSync(stateDir(id), { recursive: true, force: true });
	rmSync(runDir(id), { recursive: true, force: true });
	done.push("scratch copy deleted");
	const transcripts = removeClaudeTranscripts(id);
	if (transcripts) done.push(`${transcripts} Claude Code transcript folder${transcripts === 1 ? "" : "s"} of the lab deleted`);
	return done;
}

/**
 * Claude Code (behind pi-claude-bridge) keeps a transcript folder per working directory, named
 * after its path. Only the folders of this lab's own directories are removed.
 */
function removeClaudeTranscripts(id: string): number {
	const projects = join(process.env.CLAUDE_CONFIG_DIR || join(homedir(), ".claude"), "projects");
	if (!existsSync(projects)) return 0;
	const prefix = runDir(id).replace(/[^A-Za-z0-9]/g, "-");
	let removed = 0;
	for (const name of readdirSync(projects)) {
		if (name !== prefix && !name.startsWith(`${prefix}-`)) continue;
		rmSync(join(projects, name), { recursive: true, force: true });
		removed++;
	}
	return removed;
}

// ---------- driving: panes, typing, keys, screens, screenshots ----------

/** Panes in the lab window now, named P1, P2… when the lab opened them, else by terminal (a pane a command opened). */
export function panes(id: string): LabPane[] {
	const names = readRun(id)?.names ?? {};
	const listing = appJson(id, ["ls"], { check: false }) ?? {};
	const out: LabPane[] = [];
	for (const space of listing.spaces ?? []) {
		for (const tab of space.tabs ?? []) {
			for (const t of tab.terminals ?? []) {
				if (t.pane) out.push({ name: names[t.terminal] ?? t.terminal, terminal: t.terminal, pane: t.pane });
			}
		}
	}
	return out;
}

function paneNamed(id: string, name: string): LabPane {
	const all = panes(id);
	const want = name.trim().toLowerCase();
	const hit = all.find((p) => p.name.toLowerCase() === want || p.terminal.toLowerCase() === want);
	if (!hit) throw new Error(`no pane "${name}"; panes now: ${all.map((p) => p.name).join(", ") || "none"}`);
	return hit;
}

const ANSI = /\u001b\[[0-9;?]*[ -/]*[@-~]|\u001b\][^\u0007\u001b]*(?:\u0007|\u001b\\)/g;

function screen(id: string, terminal: string, history = 0): string {
	return hc(id, ["read", terminal, "--lines", String(history)], { check: false, timeout: 15_000 }).replace(ANSI, "");
}

/** The end of a screen; runs of blank rows (a fullscreen app's padding) become one. */
function tail(text: string, lines: number): string {
	const rows = text.split("\n").map((row) => row.trimEnd());
	const squeezed = rows.filter((row, i) => row || rows[i - 1]);
	return squeezed.join("\n").trim().split("\n").slice(-lines).join("\n");
}

/** What every pane (or one) shows now, as a person reading the window would see it. */
export function screens(id: string, only?: string, lines = SCREEN_LINES, history = 0): string {
	const all = panes(id);
	const shown = only ? [paneNamed(id, only)] : all;
	return [
		`Panes now: ${all.map((p) => p.name).join(", ") || "none"}`,
		...shown.map((p) => `--- ${p.name} ---\n${tail(screen(id, p.terminal, history), lines) || "(blank)"}`),
	].join("\n");
}

const stateOf = (terminal: any) => (typeof terminal?.status === "object" ? terminal.status?.state : terminal?.status);

/** Wait until no screen has changed for `quiet` seconds and no program reports it is working. */
export async function settle(id: string, quiet = 2, seconds = 240): Promise<boolean> {
	const end = Date.now() + seconds * 1000;
	let last = "";
	let since = Date.now();
	for (;;) {
		const all = panes(id);
		const now = all.map((p) => `${p.terminal}\u0000${screen(id, p.terminal)}`).join("\u0001");
		const working = all.some((p) => stateOf(parseJson(hc(id, ["get", p.terminal, "--json"], { check: false }))) === "working");
		if (now !== last || working) {
			last = now;
			since = Date.now();
		}
		if (Date.now() - since >= quiet * 1000) return true;
		if (Date.now() > end) return false;
		await sleep(400);
	}
}

const unsettled = (quiet: boolean) => (quiet ? "" : "\n(The screens were still changing after 4 minutes.)");

/** Open a pane beside the last one, in the project copy: a shell, or Pi on the lab profile. */
export async function openPane(id: string, program: "shell" | "pi"): Promise<string> {
	const record = readRun(id)!;
	const before = panes(id);
	const from = before.at(-1);
	if (!from?.pane) throw new Error("the lab has no pane to open beside");
	const argv = program === "pi" ? record.pi : [process.env.SHELL || "/bin/sh", "-l"];
	// pane.split has no folder argument: the folder goes in as data to a tiny shell, never as shell source.
	const split = ["/bin/sh", "-c", 'cd "$1" && shift && exec "$@"', "lab", record.startDir, ...argv];
	appJson(id, ["do", "pane.split", JSON.stringify({ pane: from.pane, direction: "right", argv: split })], { timeout: 20_000 });
	const known = new Set(before.map((p) => p.terminal));
	const opened = await until(() => panes(id).find((p) => !known.has(p.terminal)), 30, "the new pane");
	const name = `P${record.paneCount + 1}`;
	updateRun(id, { names: { ...record.names, [opened.terminal]: name }, paneCount: record.paneCount + 1 });
	await until(() => /\S/.test(screen(id, opened.terminal)), 60, `${name} to show something`);
	const quiet = await settle(id);
	const now = screens(id);
	log(id, { kind: "open", pane: name, program, screens: now });
	return `Opened ${name} (${program}).${unsettled(quiet)}\n${now}`;
}

/** Characters `hc keys` types as themselves: it has no key for shifted symbols or non-ASCII. */
const PLAIN_KEY = /^[a-z0-9\-=[\]\\;',./`]$/;

/**
 * hc keys names for the characters of typed text. A capital is shift and its letter: hc would
 * type a bare "P" as "p". Characters hc cannot type are refused, never typed as something else.
 */
export function keysFor(text: string): string[] {
	const untypable = new Set<string>();
	const keys = [...text].map((ch) => {
		if (ch === " ") return "space";
		if (ch === "\t") return "tab";
		if (/^[A-Z]$/.test(ch)) return `shift+${ch.toLowerCase()}`;
		if (!PLAIN_KEY.test(ch)) untypable.add(ch);
		return ch;
	});
	if (untypable.size) {
		const list = [...untypable].map((ch) => JSON.stringify(ch)).join(" ");
		throw new Error(
			`typing key by key cannot type ${list}: Herdr has keys only for letters, digits, space and - = [ ] \\ ; ' , . / \`. Leave those characters out of a key-by-key draft, or type with enter: true, which pastes any text.`,
		);
	}
	return keys;
}

/** Type text into a pane as a person would; with enter, it is pasted and submitted. */
export async function typeInPane(id: string, name: string, text: string, enter: boolean): Promise<string> {
	const pane = paneNamed(id, name);
	if (enter) hc(id, ["send", pane.terminal, text, "--force", "--json"], { timeout: 30_000 });
	else {
		const keys = keysFor(text);
		for (let i = 0; i < keys.length; i += 64) hc(id, ["keys", pane.terminal, ...keys.slice(i, i + 64), "--json"], { timeout: 30_000 });
	}
	await sleep(800);
	const quiet = await settle(id);
	const now = screens(id);
	log(id, { kind: "type", pane: pane.name, text, enter, screens: now });
	return `Typed in ${pane.name}: ${text}${enter ? " ⏎" : ""}${unsettled(quiet)}\n${now}`;
}

export async function pressKeys(id: string, name: string, keys: string[]): Promise<string> {
	const pane = paneNamed(id, name);
	hc(id, ["keys", pane.terminal, ...keys, "--json"], { timeout: 30_000 });
	await sleep(800);
	const quiet = await settle(id);
	const now = screens(id);
	log(id, { kind: "keys", pane: pane.name, keys, screens: now });
	return `Pressed in ${pane.name}: ${keys.join(" ")}${unsettled(quiet)}\n${now}`;
}

export function readScreens(id: string, name: string | undefined, lines: number, history: number): string {
	const now = screens(id, name, lines, history);
	log(id, { kind: "read", screens: now });
	return now;
}

/** A screenshot of the Herdr Lab window, scaled for a model to look at. */
export function screenshot(id: string): { n: number; file: string; data: string; mimeType: string } {
	const record = readRun(id)!;
	const n = record.shots.length + 1;
	const file = join(runDir(id), `shot-${n}.png`);
	app(id, ["shot", file], { timeout: 20_000 });
	if (!existsSync(file)) throw new Error("Herdr Lab did not save the screenshot");
	let view = file;
	if (MAC) {
		view = join(runDir(id), `shot-${n}-view.jpg`);
		run(undefined, "/usr/bin/sips", ["-Z", "1600", "-s", "format", "jpeg", file, "--out", view]);
	}
	updateRun(id, { shots: [...record.shots, file] });
	log(id, { kind: "shot", n, file });
	return { n, file, data: readFileSync(view).toString("base64"), mimeType: MAC ? "image/jpeg" : "image/png" };
}

export async function closePane(id: string, name: string): Promise<string> {
	const pane = paneNamed(id, name);
	if (pane.name === "P1") throw new Error("P1 holds the lab's window open; close the panes you opened");
	app(id, ["do", "pane.close", JSON.stringify({ pane: pane.pane })], { timeout: 15_000 });
	await until(() => !panes(id).some((p) => p.terminal === pane.terminal), 20, `${pane.name} to close`);
	const now = screens(id);
	log(id, { kind: "close", pane: pane.name, screens: now });
	return `Closed ${pane.name}.\n${now}`;
}

/** Mark the start of a check: every action after it, until the next mark, is that check's evidence. */
export function beginCheck(id: string, n: number): string {
	const check = readRun(id)!.plan.checks.find((c) => c.n === n);
	if (!check) throw new Error(`there is no check ${n}`);
	log(id, { kind: "check", n });
	return `Check ${n} · ${check.title}\n\n${screens(id)}`;
}
