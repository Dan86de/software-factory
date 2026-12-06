/**
 * The lab's doctor: read-only. It starts and stops nothing and changes no file, ref or setting.
 *
 * Without a run it checks what a run needs: this system, herdr-core, the Herdr app, Pi, the
 * model and whether it is signed in, and the project. With a run it checks that lab: that it is
 * up, whose it is, and whether its copy is still the project as it is now.
 */
import { spawnSync } from "node:child_process";
import { relative } from "node:path";
import { findExecutable, hcPath } from "../herdr/herdr.ts";
import { coreUp, dailyAgentDir, gitState, herdrApp, isLabId, listLabs, projectOf, readJson, readRun } from "./lab.ts";

export interface Finding {
	name: string;
	ok: boolean;
	detail: string;
}

export interface Doctor {
	ok: boolean;
	findings: Finding[];
}

const alive = (pid: number | undefined) => {
	if (!pid) return false;
	try {
		process.kill(pid, 0);
		return true;
	} catch {
		return false;
	}
};

function version(bin: string): string {
	const result = spawnSync(bin, ["--version"], { encoding: "utf8", timeout: 15_000 });
	return result.status === 0 ? (result.stdout || result.stderr).trim().split("\n")[0] : "";
}

/** The model a run uses when none is given: Pi's own default, from its settings. */
export function defaultModel(): { model?: string; thinking: string } {
	const settings = readJson(`${dailyAgentDir()}/settings.json`);
	const model = settings.defaultProvider && settings.defaultModel ? `${settings.defaultProvider}/${settings.defaultModel}` : undefined;
	return { model, thinking: typeof settings.defaultThinkingLevel === "string" ? settings.defaultThinkingLevel : "medium" };
}

/** Whether Pi lists the model as available: its provider is set up and signed in. */
function modelReady(pi: string, model: string): Finding {
	const [provider, ...rest] = model.split("/");
	const id = rest.join("/");
	if (!provider || !id) return { name: "model", ok: false, detail: `${model} is not provider/id` };
	const listed = spawnSync(pi, ["--list-models", id], { encoding: "utf8", timeout: 60_000 });
	const rows = (listed.stdout ?? "").split("\n").map((row) => row.trim().split(/\s+/));
	const found = rows.some(([p, m]) => p === provider && m === id);
	return found
		? { name: "model", ok: true, detail: `${model} is available` }
		: { name: "model", ok: false, detail: `pi --list-models does not list ${model}: sign in to ${provider}, or pass --model` };
}

export function doctor(options: { cwd: string; model?: string; pi?: string }): Doctor {
	const findings: Finding[] = [];
	const add = (name: string, ok: boolean, detail: string) => findings.push({ name, ok, detail });

	const platform = process.platform === "darwin" || process.platform === "linux";
	add("system", platform, platform ? process.platform : `${process.platform}: the lab needs macOS or Linux`);

	const hc = hcPath();
	add("herdr-core", Boolean(hc), hc ? `${version(hc) || "hc (no version)"} at ${hc}` : "hc is not on PATH or in ~/.local/bin");

	try {
		const app = herdrApp();
		add("Herdr app", true, `${app.version} at ${app.path}`);
	} catch (error) {
		add("Herdr app", false, (error as Error).message);
	}

	const pi = options.pi ?? findExecutable("pi");
	add("pi", Boolean(pi), pi ? `${version(pi) || "(no version)"} at ${pi}` : "pi is not on PATH");

	const model = options.model ?? defaultModel().model;
	if (!model) add("model", false, "no --model and no default model in Pi's settings");
	else if (pi) findings.push(modelReady(pi, model));

	try {
		const { root } = projectOf(options.cwd);
		add("project", true, root);
		const scratch = spawnSync("git", ["-C", root, "check-ignore", "-q", ".scratch/verify"]).status === 0;
		add("evidence ignored", scratch, scratch ? ".scratch/ is ignored by git" : ".scratch/ is not ignored by git: add it to .gitignore so evidence is never committed");
	} catch (error) {
		add("project", false, (error as Error).message);
	}

	for (const lab of listLabs()) {
		const mine = alive(lab.ownerPid);
		add(
			`lab ${lab.id}`,
			mine,
			mine ? `running for pid ${lab.ownerPid}` : `left behind by pid ${lab.ownerPid ?? "?"}: factory-lab stop ${lab.id}`,
		);
	}
	return { ok: findings.every((f) => f.ok), findings };
}

/** One lab: up, whose, and whether its copy is the project as it is now. */
export function doctorRun(id: string): Doctor {
	const findings: Finding[] = [];
	const add = (name: string, ok: boolean, detail: string) => findings.push({ name, ok, detail });
	if (!isLabId(id)) return { ok: false, findings: [{ name: "lab", ok: false, detail: `${id} is not a lab ID (lab- and six hex characters)` }] };
	const record = readRun(id);
	if (!record) return { ok: false, findings: [{ name: "lab", ok: false, detail: `${id} has no run record: it is not running` }] };

	add("run", true, `${record.run}, evidence in ${relative(record.project, record.folder)}`);
	add("owner", alive(record.ownerPid), alive(record.ownerPid) ? `pid ${record.ownerPid} is running` : `pid ${record.ownerPid} is gone: the lab was left behind`);
	add("core", coreUp(id), coreUp(id) ? "the lab's core is up" : "the lab's core is not running");
	add("window", alive(record.appPid), alive(record.appPid) ? `Herdr Lab ${record.app?.version ?? "?"}, pid ${record.appPid}` : "no Herdr Lab window");
	const now = gitState(record.project);
	// No tree means git could not read the project: that never counts as a match.
	const fresh = Boolean(now.tree) && now.tree === record.git.tree;
	add(
		"build",
		fresh,
		fresh ? `the copy matches the project's tracked files (${record.git.commit.slice(0, 12)})` : "the project's tracked files changed since the lab copied them: start a new run",
	);
	return { ok: findings.every((f) => f.ok), findings };
}
