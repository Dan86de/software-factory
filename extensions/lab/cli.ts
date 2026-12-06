/**
 * factory-lab: the lab from a shell or an agent. Pure Node; bin/factory-lab runs it.
 *
 * stdout carries the result: JSON when piped, text in a terminal. Progress goes to stderr.
 * verify exits 0 done, 1 a check failed, 2 the lab could not finish, 3 done with checks not driven.
 */
import { readFileSync } from "node:fs";
import { relative, resolve } from "node:path";
import { exitCode, type Plan, planFromChecks, planFromFeature, verdictLine } from "./checks.ts";
import { defaultModel, type Doctor, doctor, doctorRun } from "./doctor.ts";
import { findExecutable } from "../herdr/herdr.ts";
import { isLabId, listLabs, projectOf, stopLab } from "./lab.ts";
import { startVerify } from "./verify.ts";

const HELP = `factory-lab - check a product in a private Herdr lab and keep the evidence

Usage:
  factory-lab verify <feature.md> [options]      check every step of a feature file of the manual
  factory-lab verify --check "<check>"... [options]   check what you describe, in order
  factory-lab doctor [<lab-id>] [--model provider/id] [--project DIR]
  factory-lab list
  factory-lab stop <lab-id>|all

verify options:
  --model provider/id   the lab agent's model (default: Pi's default model)
  --thinking LEVEL      its thinking level (default: Pi's default, else medium)
  --behind              open the lab window behind the others
  --minutes N           stop the lab agent after N minutes (default 20)
  --project DIR         the project (default: the current folder)

A run writes <project>/.scratch/verify/<run>/: evidence.md, the screenshots and transcript.log.
Each step under "## Steps" of a feature file is a check, and so is "## Behind it".
A check is pass, fail or not driven. manual is never the lab's call: change a fail to manual,
with a note, when the change meant it and the manual changes in the same PR.

Exit codes for verify: 0 done, 1 a check failed, 2 the lab could not finish, 3 done with checks not driven.
doctor is read-only and exits 0 when everything is ready, 2 when not.`;

type Flags = Record<string, string | boolean | string[]>;

const BOOLEAN = new Set(["behind", "help"]);

function parse(argv: string[]): { command?: string; positional: string[]; flags: Flags } {
	const [command, ...rest] = argv;
	const positional: string[] = [];
	const flags: Flags = {};
	for (let i = 0; i < rest.length; i++) {
		const arg = rest[i];
		if (arg === "-h") flags.help = true;
		else if (arg.startsWith("--")) {
			const key = arg.slice(2);
			if (BOOLEAN.has(key)) flags[key] = true;
			else {
				const value = rest[++i];
				if (value === undefined) throw new Error(`${arg} needs a value`);
				if (key === "check") flags.check = [...((flags.check as string[]) ?? []), value];
				else flags[key] = value;
			}
		} else positional.push(arg);
	}
	return { command, positional, flags };
}

const asText = process.stdout.isTTY;
const print = (value: unknown, text: string) => process.stdout.write(asText ? `${text}\n` : `${JSON.stringify(value, null, 2)}\n`);
const progress = (step: string) => process.stderr.write(`· ${step}\n`);

function doctorText(result: Doctor): string {
	return [...result.findings.map((f) => `${f.ok ? "✓" : "✗"} ${f.name}: ${f.detail}`), result.ok ? "Ready." : "Not ready."].join("\n");
}

function planFor(project: string, positional: string[], flags: Flags): Plan {
	const checks = (flags.check as string[] | undefined) ?? [];
	if (positional.length && checks.length) throw new Error("give a feature file or --check, not both");
	if (positional.length > 1) throw new Error("give one feature file: start a fresh run per feature");
	if (positional.length) {
		const file = resolve(positional[0]);
		return planFromFeature(readFileSync(file, "utf8"), relative(project, file));
	}
	return planFromChecks(checks);
}

async function verify(positional: string[], flags: Flags): Promise<number> {
	const cwd = resolve((flags.project as string) ?? ".");
	const { root } = projectOf(cwd);
	const plan = planFor(root, positional, flags);
	const defaults = defaultModel();
	const model = (flags.model as string) ?? defaults.model;
	if (!model) throw new Error("no --model, and Pi's settings have no default model");
	const pi = findExecutable("pi");
	if (!pi) throw new Error("pi is not on PATH");
	const minutes = flags.minutes === undefined ? undefined : Number(flags.minutes);
	if (minutes !== undefined && !(minutes > 0)) throw new Error("--minutes needs a positive number");

	const handle = startVerify(
		{
			cwd,
			plan,
			model,
			thinking: (flags.thinking as string) ?? defaults.thinking,
			behind: Boolean(flags.behind),
			pi: [pi],
			limitMs: minutes === undefined ? undefined : minutes * 60_000,
		},
		{
			progress,
			started: (record) => progress(`lab ${record.id} is open; run ${record.run} checks ${plan.checks.length} thing${plan.checks.length === 1 ? "" : "s"}`),
		},
	);
	let interrupted = false;
	process.on("SIGINT", () => {
		if (interrupted) process.exit(130);
		interrupted = true;
		progress("stopping: the evidence is written and the lab closed (Ctrl+C again to leave it)");
		handle.stop();
	});
	const result = await handle.done;
	const checks = plan.checks.map((check) => {
		const r = result.outcome?.results.find((x) => x.check === check.n);
		return { n: check.n, title: check.title, verdict: r?.verdict ?? "not decided", note: r?.note };
	});
	const summary = {
		run: result.run,
		lab: result.id,
		verdict: verdictLine(result.verdict, plan).replace(/\*\*/g, ""),
		kind: result.verdict.kind,
		evidence: result.evidence,
		checks,
		problem: result.problem,
		warnings: result.warnings,
		teardown: result.teardown,
	};
	print(
		summary,
		[
			`${summary.verdict}`,
			...checks.map((c) => `  ${c.n}. ${c.title}: ${c.verdict}${c.note ? ` (${c.note})` : ""}`),
			...(result.problem ? [`Problem: ${result.problem}`] : []),
			...result.warnings.map((w) => `Warning: ${w}`),
			`Evidence: ${result.evidence}`,
			`Teardown: ${result.teardown.join(", ")}`,
		].join("\n"),
	);
	return exitCode(result.verdict);
}

async function main(argv: string[]): Promise<number> {
	const { command, positional, flags } = parse(argv);
	if (!command || command === "help" || command === "--help" || command === "-h" || flags.help) {
		process.stdout.write(`${HELP}\n`);
		return command && command !== "help" && command !== "--help" && command !== "-h" && !flags.help ? 2 : 0;
	}
	switch (command) {
		case "verify":
			return verify(positional, flags);
		case "doctor": {
			const result = positional[0]
				? doctorRun(positional[0])
				: doctor({ cwd: resolve((flags.project as string) ?? "."), model: flags.model as string | undefined });
			print(result, doctorText(result));
			return result.ok ? 0 : 2;
		}
		case "list": {
			const labs = listLabs().map((lab) => ({ id: lab.id, run: lab.run, project: lab.project, owner: lab.ownerPid, created: lab.created }));
			print(labs, labs.length ? labs.map((l) => `${l.id}  ${l.run}  ${l.project}  pid ${l.owner}`).join("\n") : "No lab is open.");
			return 0;
		}
		case "stop": {
			const target = positional[0];
			if (!target) throw new Error("say which lab to stop, or all");
			const labs = target === "all" ? listLabs() : listLabs().filter((lab) => lab.id === target);
			if (target !== "all" && !isLabId(target)) throw new Error(`${target} is not a lab ID`);
			if (target !== "all" && labs.length === 0) throw new Error(`${target} is not open`);
			const out: { id: string; done: string[] }[] = [];
			for (const lab of labs) {
				let owner = false;
				try {
					if (lab.ownerPid && lab.ownerPid !== process.pid) {
						process.kill(lab.ownerPid, 0);
						owner = true;
					}
				} catch {}
				const done = owner
					? [`left alone: pid ${lab.ownerPid} is still running it`]
					: await stopLab(lab.id).catch((error: Error) => [`failed: ${error.message}`]);
				out.push({ id: lab.id, done });
			}
			print(out, out.length ? out.map((o) => `${o.id}: ${o.done.join(", ")}`).join("\n") : "No lab is open.");
			return 0;
		}
		default:
			process.stderr.write(`Unknown command ${command}.\n\n${HELP}\n`);
			return 2;
	}
}

main(process.argv.slice(2)).then(
	(code) => process.exit(code),
	(error: Error) => {
		process.stderr.write(`factory-lab: ${error.message}\n`);
		process.exit(2);
	},
);
