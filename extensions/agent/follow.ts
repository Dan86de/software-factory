/**
 * Main's side of reports: follow `hc events` for this Pi's children and the report documents, read
 * each report that changes, and hand over the note it makes. When `hc events` ends, as it does when
 * the core restarts, it starts again; the snapshot it starts with catches up on missed reports.
 *
 * Plain Node: no Pi imports.
 */
import { followEvents, type Following, readDoc } from "../herdr/api.ts";
import { newReportWatch, type Note, onEvent, onReport, REPORT_DOC } from "./reports.ts";

/** The wait before following again doubles while `hc events` keeps ending, up to a minute. */
const RESTART_MS = 2_000;
const RESTART_MAX_MS = 60_000;

/**
 * Follows the reports of `parent`'s agents, calling `onNote` with each new one, until `stop`.
 * `onTrouble` hears why following stopped for a while, or a report could not be read.
 */
export function followReports(
	parent: string,
	onNote: (note: Note) => void,
	onTrouble: (why: string) => void = () => {},
	env: NodeJS.ProcessEnv = process.env,
): Following {
	const watch = newReportWatch();
	let following: Following | undefined;
	let restart: NodeJS.Timeout | undefined;
	let stopped = false;
	let wait = RESTART_MS;

	const start = () => {
		following = followEvents(
			["--children-of", parent, "--doc", `${REPORT_DOC}*`],
			(record) => {
				wait = RESTART_MS;
				for (const read of onEvent(watch, record)) {
					readDoc(read.doc, env).then(
						(doc) => {
							const note = stopped ? undefined : onReport(watch, read, doc);
							if (note) onNote(note);
						},
						(error) => onTrouble(`could not read ${read.doc}: ${error instanceof Error ? error.message : String(error)}`),
					);
				}
			},
			(why) => {
				if (stopped) return;
				onTrouble(`following agent reports stopped (${why}); trying again in ${wait / 1000}s`);
				restart = setTimeout(start, wait);
				wait = Math.min(wait * 2, RESTART_MAX_MS);
			},
			env,
		);
	};
	start();

	return {
		stop() {
			stopped = true;
			clearTimeout(restart);
			following?.stop();
		},
	};
}
