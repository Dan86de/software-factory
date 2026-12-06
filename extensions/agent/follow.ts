/**
 * Main's side of reports: follow `hc events` for this Pi's children and the report documents, read
 * each report that changes, and hand over the note it makes, oldest first. When `hc events` ends,
 * as it does when the core restarts, it starts again; the snapshot it starts with catches up on
 * missed reports.
 *
 * Plain Node: no Pi imports.
 */
import { type Doc, followEvents, type Following, readDoc } from "../herdr/api.ts";
import { newReportWatch, type Note, noteLine, onEvent, onReport, REPORT_DOC } from "./reports.ts";

/** The wait before following again doubles while `hc events` keeps ending, up to a minute. */
const RESTART_MS = 2_000;
const RESTART_MAX_MS = 60_000;

export interface FollowOptions {
	/** Hears why following stopped for a while, or a report could not be read. */
	onTrouble?: (why: string) => void;
	/** The environment that names the core: this process's by default. */
	env?: NodeJS.ProcessEnv;
	/** Reads a report document: `readDoc` in that core by default. */
	read?: (doc: string) => Promise<Doc>;
}

/** Follows the reports of `parent`'s agents, calling `onNote` with each new one, until `stop`. */
export function followReports(parent: string, onNote: (note: Note) => void, options: FollowOptions = {}): Following {
	const { onTrouble = () => {}, env = process.env, read: readReport = (doc: string) => readDoc(doc, env) } = options;
	const watch = newReportWatch();
	let following: Following | undefined;
	let restart: NodeJS.Timeout | undefined;
	let stopped = false;
	let wait = RESTART_MS;
	// One read at a time, in the order the events came: notes come out oldest first.
	let reads: Promise<void> = Promise.resolve();

	const start = () => {
		following = followEvents(
			["--children-of", parent, "--doc", `${REPORT_DOC}*`],
			(record) => {
				wait = RESTART_MS;
				for (const read of onEvent(watch, record)) {
					reads = reads.then(async () => {
						// A read queued before `stop` is not made: nobody follows any more.
						if (stopped) return;
						let doc: Doc;
						try {
							doc = await readReport(read.doc);
						} catch (error) {
							if (!stopped) onTrouble(`could not read ${read.doc}: ${error instanceof Error ? error.message : String(error)}`);
							return;
						}
						const note = stopped ? undefined : onReport(watch, read, doc);
						try {
							if (note) onNote(note);
						} catch (error) {
							// One failed hand-over must not stop the reports after it.
							onTrouble(`could not hand over ${noteLine(note!)}: ${error instanceof Error ? error.message : String(error)}`);
						}
					});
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
