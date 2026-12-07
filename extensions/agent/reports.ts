/**
 * Reports, from the agent that leaves one to the note Main shows.
 *
 * An agent's `agent_report` writes the hc document `factory.report.<its terminal>`. Main follows
 * `hc events` for its children and for those documents, and this file decides what that stream
 * means: which terminals are Main's agents, which document to read when it changes, and the note a
 * report becomes. Reading the document is the caller's: hc's doc event carries only its version.
 *
 * An agent that owes a report and goes blocked, errors or exits stopped without one: that makes a
 * note too, and its screen, which the caller reads, goes to Main's model with it.
 *
 * Plain Node: no Pi imports.
 */
import { AGENT_LABEL, RUN_LABEL } from "./launch.ts";

/** Every report document's name starts with this; the rest is the reporting agent's terminal. */
export const REPORT_DOC = "factory.report.";

export const reportDoc = (terminal: string) => `${REPORT_DOC}${terminal}`;

export const REPORT_STATES = ["done", "stuck"] as const;
export type ReportState = (typeof REPORT_STATES)[number];

/** What `agent_report` writes. */
export interface Report {
	state: ReportState;
	text: string;
}

/** `value` as a report, or undefined when it is not one (a deleted document is null). */
export function parseReport(value: unknown): Report | undefined {
	const report = value as Partial<Report> | null;
	if (!report || typeof report !== "object" || typeof report.text !== "string") return undefined;
	if (!(REPORT_STATES as readonly unknown[]).includes(report.state)) return undefined;
	return { state: report.state as ReportState, text: report.text };
}

/** An agent's screen as read: its text, or why it could not be read. */
type Screen = { text: string } | { error: string };

/** A report as Main shows it, or `stopped`: the agent stopped without one. */
export type Note =
	| {
			agent: string;
			terminal: string;
			state: ReportState;
			/** The report's text as the agent wrote it. */
			text: string;
	  }
	| {
			agent: string;
			terminal: string;
			state: "stopped";
			/** How it stopped, such as `blocked`. */
			text: string;
			/** Its screen when Main heard it stop, or why it could not be read. */
			screen: Screen;
	  };

/**
 * A report document to read. A `quiet` read, made for a snapshot Main starts with, only learns the
 * version, so a report Main already had is not shown again.
 */
export interface Read {
	terminal: string;
	doc: string;
	quiet: boolean;
}

/** An agent stopped without a report: read its screen, then make the note with `unreportedNote`. */
export interface Unreported {
	terminal: string;
	agent: string;
	/** How it stopped, such as `blocked` or `exited with code 3`. */
	why: string;
}

/** What one event asks the caller to do: read a report document, or an agent's screen. */
export type Work = Read | Unreported;

/** What Main knows from the events so far. */
export interface ReportWatch {
	/** This Pi's agents: terminal to agent name. */
	agents: Map<string, string>;
	/** Each agent's last report version, shown or passed over. */
	seen: Map<string, number>;
	/** Each agent's first report version a doc event announced: that one and later ones came after Main followed, so none is read quietly. */
	announced: Map<string, number>;
	/** Agents that owe a report: started, or working again, since their last one. */
	owing: Set<string>;
	/** A first snapshot arrived: later ones follow a gap in the events, and what changed in it is new. */
	started: boolean;
	/**
	 * The one agent `agent_run` waits for, when this watch is that wait's. It counts though `agent_run`
	 * started it, and it stops as soon as its turn ends, or it ends at all, without a report.
	 */
	only?: string;
	/** Agents seen working since they last owed nothing: a turn that ends after that ended without a report. */
	worked: Set<string>;
}

/** Main's watch: every agent `/agent` started under it, from the snapshot `hc events` starts with. */
export const newReportWatch = (): ReportWatch => ({ agents: new Map(), seen: new Map(), announced: new Map(), owing: new Set(), started: false, worked: new Set() });

/**
 * The watch `agent_run` waits with: one agent, which owes a report from its start, as it starts with
 * a task. Its snapshot is no old news: a report written before the wait followed is the answer.
 */
export const newRunWatch = (terminal: string, agent: string): ReportWatch => ({
	...newReportWatch(),
	agents: new Map([[terminal, agent]]),
	owing: new Set([terminal]),
	started: true,
	only: terminal,
});

/** The agent's name, when `terminal` is an agent `watch` follows. */
function labelledAgent(watch: ReportWatch, terminal: unknown, labels: unknown): string | undefined {
	const all = labels as Record<string, unknown> | null | undefined;
	const name = all?.[AGENT_LABEL];
	if (typeof name !== "string" || !name) return undefined;
	if (watch.only) return terminal === watch.only ? name : undefined;
	// `agent_run` waits for that agent's report itself.
	return all?.[RUN_LABEL] ? undefined : name;
}

/** The states, as the agent's program reports them, in which an agent that owes a report stopped without one. */
const STOPPED_STATES = ["blocked", "error"];

/** The states Pi settles in when a turn ends well or is cancelled. */
const SETTLED_STATES = ["done", "idle"];

/** How a program status says the agent stopped, such as `blocked (Allow bash?)`; undefined while it has not. */
function statusStop(status: any): string | undefined {
	const state = status?.state;
	if (!STOPPED_STATES.includes(state)) return undefined;
	const message = typeof status.msg === "string" ? status.msg.trim() : "";
	return message ? `${state} (${message})` : state;
}

/**
 * How an ended terminal stopped, such as `exited with code 3`; undefined when it was killed, as
 * `/agent stop`, closing its pane and ending Main do: the person ended it, it did not stop.
 */
function finishStop(finished: any, waited: boolean): string | undefined {
	const reason = finished?.reason;
	// `agent_run` still waits for an agent the person ended: tell it.
	if (reason === "killed") return waited ? "was ended before it reported" : undefined;
	if (reason === "exited") return finished.exit_code ? `exited with code ${finished.exit_code}` : "exited";
	return `ended (${typeof reason === "string" ? reason : "unknown"})`;
}

/** Applies one agent's program status, or its end, and returns the agent when it stopped without a report. */
function onStateChange(watch: ReportWatch, terminal: string, change: { status?: any; finished?: any; turn?: unknown }): Unreported[] {
	const agent = watch.agents.get(terminal);
	if (!agent) return [];
	const state = change.status?.state;
	if (state === "working") {
		watch.owing.add(terminal);
		watch.worked.add(terminal);
	}
	const waited = watch.only === terminal;
	// hc counts the turns a program finished: a quick agent's first turn can end before the wait follows.
	if (waited && Number(change.turn) > 0) watch.worked.add(terminal);
	let why = "finished" in change ? finishStop(change.finished, waited) : statusStop(change.status);
	// Pi settles on done or idle; for the agent `agent_run` waits for, a turn that ended without a
	// report is its last, as nobody types the next one. Pi may say idle before its first turn starts.
	if (!why && waited && watch.worked.has(terminal) && SETTLED_STATES.includes(state)) why = `ended its turn without a report (${state})`;
	if ("finished" in change || why) {
		const owed = watch.owing.delete(terminal);
		watch.worked.delete(terminal);
		if (owed && why) return [{ terminal, agent, why }];
	}
	return [];
}

/**
 * Takes one line of `hc events --children-of <Main> --doc factory.report.*` and returns what to
 * read because of it: report documents, and the screens of agents that stopped without a report.
 */
export function onEvent(watch: ReportWatch, record: any): Work[] {
	// A snapshot: every child, at the start and again after events were missed.
	if (Array.isArray(record?.terminals)) {
		const quiet = !watch.started;
		watch.started = true;
		const waitedFor = watch.only && watch.agents.get(watch.only);
		watch.agents.clear();
		for (const terminal of record.terminals) {
			const name = labelledAgent(watch, terminal?.address, terminal?.labels);
			if (name && typeof terminal.address === "string") watch.agents.set(terminal.address, name);
		}
		for (const terminal of watch.seen.keys()) if (!watch.agents.has(terminal)) watch.seen.delete(terminal);
		// The agent `agent_run` waits for is gone from the snapshot: it ended and was removed in a gap.
		if (watch.only && waitedFor && !watch.agents.has(watch.only) && watch.owing.delete(watch.only)) {
			return [{ terminal: watch.only, agent: waitedFor, why: "was removed before it reported" }];
		}
		for (const terminal of watch.owing) if (!watch.agents.has(terminal)) watch.owing.delete(terminal);
		for (const terminal of watch.worked) if (!watch.agents.has(terminal)) watch.worked.delete(terminal);
		const reads: Work[] = [...watch.agents.keys()].map((terminal) => ({ terminal, doc: reportDoc(terminal), quiet }));
		// At the start an agent at work owes a report, and one stopped before Main followed is not news.
		// After a gap, an agent that owed one and stopped in it gets a note.
		const stops = record.terminals.flatMap((terminal: any) => {
			if (!watch.agents.has(terminal?.address)) return [];
			if (quiet) {
				if (terminal.status?.state === "working") watch.owing.add(terminal.address);
				return [];
			}
			const change = terminal.state === "live" || !terminal.state ? { status: terminal.status, turn: terminal.turn } : { finished: terminal };
			return onStateChange(watch, terminal.address, change);
		});
		return [...reads, ...stops];
	}

	if (record?.method !== "event") return [];
	const { type, terminal, data } = record.params ?? {};
	switch (type) {
		case "created":
		case "labels": {
			const name = labelledAgent(watch, terminal, data?.labels);
			if (name) watch.agents.set(terminal, name);
			else watch.agents.delete(terminal);
			// An agent owes a report from its start: one that exits before it works stopped too.
			if (name && type === "created") watch.owing.add(terminal);
			if (!name) watch.owing.delete(terminal);
			return [];
		}
		case "status":
			return onStateChange(watch, terminal, { status: data?.status });
		case "finished":
			return onStateChange(watch, terminal, { finished: data });
		case "removed": {
			const agent = watch.agents.get(terminal);
			const owed = watch.owing.has(terminal);
			watch.agents.delete(terminal);
			watch.worked.delete(terminal);
			watch.seen.delete(terminal);
			watch.announced.delete(terminal);
			watch.owing.delete(terminal);
			// Removed before it finished is also an end, which `agent_run` still waits for.
			return agent && owed && watch.only === terminal ? [{ terminal, agent, why: "was removed before it reported" }] : [];
		}
		case "doc": {
			const name = typeof data?.name === "string" ? data.name : "";
			const from = name.startsWith(REPORT_DOC) ? name.slice(REPORT_DOC.length) : "";
			// Every report in the core comes by; only this Pi's agents' count.
			if (!watch.agents.has(from)) return [];
			if (!watch.announced.has(from) && typeof data.version === "number") watch.announced.set(from, data.version);
			// It reported: it owes nothing until it works again.
			watch.owing.delete(from);
			return [{ terminal: from, doc: name, quiet: false }];
		}
		default:
			return [];
	}
}

/** The note for a report document read for `read`, or undefined when there is nothing new to show. */
export function onReport(watch: ReportWatch, read: Read, doc: { value: unknown; version: number }): Note | undefined {
	const agent = watch.agents.get(read.terminal);
	if (!agent) return undefined;
	// Reads can finish out of order; a version already seen is old news.
	if (doc.version <= (watch.seen.get(read.terminal) ?? 0)) return undefined;
	watch.seen.set(read.terminal, doc.version);
	const report = parseReport(doc.value);
	// A quiet read can come back with a report written after Main followed, which a doc event announced.
	const quiet = read.quiet && doc.version < (watch.announced.get(read.terminal) ?? Number.POSITIVE_INFINITY);
	if (quiet || !report) return undefined;
	return { agent, terminal: read.terminal, state: report.state, text: report.text };
}

/** The note for an agent that stopped without a report, with its screen as read: `{ text }`, or `{ error }` when it could not be. */
export function unreportedNote(unreported: Unreported, screen: Screen): Note {
	const read = "text" in screen ? { text: screen.text.replace(/\s+$/, "") } : screen;
	return { agent: unreported.agent, terminal: unreported.terminal, state: "stopped", text: unreported.why, screen: read };
}

/** How each state reads: in the note the person sees, and in the message to Main's model. */
const STATE_WORDS: Record<Note["state"], { note: string; message: string }> = {
	done: { note: "is done", message: "is done" },
	stuck: { note: "is stuck", message: "is stuck and needs the person" },
	stopped: { note: "stopped without a report", message: "stopped without a report" },
};

/** A note's parts, for a caller that styles them: `reviewer`, `is done:`, then the report's text, whole and as one line. */
export function noteParts(note: Note): { agent: string; status: string; text: string; line: string } {
	const text = note.text.trim();
	const { note: said } = STATE_WORDS[note.state];
	return { agent: note.agent, status: text ? `${said}:` : `${said}.`, text, line: text.replace(/\s+/g, " ") };
}

/** The note as one line: `reviewer is done: <text>`, the text's lines run together. */
export function noteLine(note: Note): string {
	const { agent, status, line } = noteParts(note);
	return [agent, status, line].filter(Boolean).join(" ");
}

/** The custom message a report reaches Main's model as, with the person's next prompt. */
export const REPORT_MESSAGE = "agent-report-message";

/**
 * The message that hands `note` to Main's model. Pi shows it nowhere: the note already showed.
 * It says who reported, so the model takes it as an agent's report, not as the person's words.
 * An agent that stopped without a report is handed over with its screen.
 */
export function reportMessage(note: Note): { customType: string; content: string; display: false; details: Note } {
	const who = `${note.agent}, an agent the person started with /agent beside you (terminal ${note.terminal})`;
	let content: string;
	if (note.state === "stopped") {
		const { screen } = note;
		const shown = "text" in screen ? screen.text || "(the screen is empty)" : `(its screen could not be read: ${screen.error})`;
		content = `No report from ${who}: it ${STATE_WORDS.stopped.message}: ${note.text}. Its screen:\n\n${shown}`;
	} else {
		content = `Report from ${who}; it ${STATE_WORDS[note.state].message}:\n\n${note.text.trim() || "(no text)"}`;
	}
	return { customType: REPORT_MESSAGE, content, display: false, details: note };
}
