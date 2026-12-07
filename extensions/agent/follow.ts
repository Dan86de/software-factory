/**
 * Main's side of reports: follow `hc events` for this Pi's children and the report documents, read
 * each report that changes, and the screen of each agent that stopped without one, and hand over
 * the note it makes, oldest first. When `hc events` ends,
 * as it does when the core restarts, it starts again; the snapshot it starts with catches up on
 * missed reports.
 *
 * Plain Node: no Pi imports.
 */
import { type Doc, followEvents, type Following, readDoc, readScreen } from "../herdr/api.ts";
import { newReportWatch, newRunWatch, type Note, noteLine, onEvent, onReport, REPORT_DOC, type ReportWatch, reportDoc, unreportedNote, type Work } from "./reports.ts";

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
	/** Reads an agent's screen: `readScreen` in that core by default. */
	screen?: (terminal: string) => Promise<string>;
}

const message = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** Follows the reports of `parent`'s agents, calling `onNote` with each new one, until `stop`. */
export function followReports(parent: string, onNote: (note: Note) => void, options: FollowOptions = {}): Following {
	return follow(["--children-of", parent, "--doc", `${REPORT_DOC}*`], newReportWatch(), onNote, options);
}

/**
 * Waits for the report of the agent `agent` in `terminal`, which started with a task: its report,
 * or a `stopped` note when it blocks, errors, ends its turn or ends at all without one. A report it
 * wrote before the wait began counts. `signal` ends the wait with an error.
 */
export function waitForReport(terminal: string, agent: string, options: FollowOptions & { signal?: AbortSignal } = {}): Promise<Note> {
	const { signal, ...rest } = options;
	return new Promise((resolve, reject) => {
		if (signal?.aborted) return reject(new Error("cancelled"));
		let following: Following | undefined;
		const done = (end: () => void) => {
			following?.stop();
			signal?.removeEventListener("abort", cancel);
			end();
		};
		const cancel = () => done(() => reject(new Error("cancelled")));
		signal?.addEventListener("abort", cancel, { once: true });
		following = follow(["--terminal", terminal, "--doc", reportDoc(terminal)], newRunWatch(terminal, agent), (note) => done(() => resolve(note)), rest);
	});
}

/** Follows `hc events <args>` with `watch`, calling `onNote` with each note, oldest first, until `stop`. */
function follow(args: string[], watch: ReportWatch, onNote: (note: Note) => void, options: FollowOptions): Following {
	const {
		onTrouble = () => {},
		env = process.env,
		read: readReport = (doc: string) => readDoc(doc, env),
		screen: readAgentScreen = (terminal: string) => readScreen(terminal, env),
	} = options;
	let following: Following | undefined;
	let restart: NodeJS.Timeout | undefined;
	let stopped = false;
	let wait = RESTART_MS;
	// One read at a time, in the order the events came: notes come out oldest first.
	let reads: Promise<void> = Promise.resolve();

	/** The note `work` makes once read, or undefined when there is none. */
	const noteFor = async (work: Work): Promise<Note | undefined> => {
		if (!("doc" in work)) {
			// A screen that cannot be read still leaves the note: the agent stopped all the same.
			const screen = await readAgentScreen(work.terminal).then(
				(text) => ({ text }),
				(error) => ({ error: message(error) }),
			);
			return unreportedNote(work, screen);
		}
		let doc: Doc;
		try {
			doc = await readReport(work.doc);
		} catch (error) {
			if (!stopped) onTrouble(`could not read ${work.doc}: ${message(error)}`);
			return undefined;
		}
		return stopped ? undefined : onReport(watch, work, doc);
	};

	const start = () => {
		following = followEvents(
			args,
			(record) => {
				wait = RESTART_MS;
				for (const work of onEvent(watch, record)) {
					reads = reads.then(async () => {
						// A read queued before `stop` is not made: nobody follows any more.
						if (stopped) return;
						const note = await noteFor(work);
						if (!note || stopped) return;
						try {
							onNote(note);
						} catch (error) {
							// One failed hand-over must not stop the reports after it.
							onTrouble(`could not hand over ${noteLine(note)}: ${message(error)}`);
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
