/** Every feature file of the manual is something factory-lab verify can run. */
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { planFromFeature } from "../extensions/lab/checks.ts";

const MANUAL = join(dirname(fileURLToPath(import.meta.url)), "..", "docs", "manual");
const features = readdirSync(MANUAL).filter((name) => name.endsWith(".md") && name !== "README.md");

test("the manual's README lists every feature file", () => {
	const readme = readFileSync(join(MANUAL, "README.md"), "utf8");
	for (const name of features) assert.match(readme, new RegExp(`\\(\\./${name.replace(".", "\\.")}\\)`), `${name} is not listed`);
});

for (const name of features) {
	test(`docs/manual/${name} is a feature file with checks`, () => {
		const plan = planFromFeature(readFileSync(join(MANUAL, name), "utf8"), `docs/manual/${name}`);
		assert.ok(plan.checks.length >= 3, `${name} has ${plan.checks.length} checks`);
		for (const check of plan.checks) assert.ok(check.text.split("\n").length >= 2, `${name} check ${check.n} says no result to see`);
	});
}
