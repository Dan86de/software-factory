/**
 * Reports, from the agent that leaves one to the note Main shows.
 *
 * An agent's `agent_report` writes the hc document `factory.report.<its terminal>`. Main follows
 * `hc events` for its children and for those documents, and this file decides what that stream
 * means: which terminals are Main's agents, which document to read when it changes, and the note a
 * report becomes. Reading the document is the caller's: hc's doc event carries only its version.
 *
 * Plain Node: no Pi imports.
 */
import { AGENT_LABEL } from "./launch.ts";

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

/** A report as Main shows it. */
export interface Note {
	agent: string;
	terminal: string;
	state: ReportState;
	/** The report's text as the agent wrote it. */
	text: string;
}

/**
 * A report document to read. A `quiet` read, made for a snapshot Main starts with, only learns the
 * version, so a report Main already had is not shown again.
 */
export interface Read {
	terminal: string;
	doc: string;
	quiet: boolean;
}

/** What Main knows from the events so far. */
export interface ReportWatch {
	/** This Pi's agents: terminal to agent name. */
	agents: Map<string, string>;
	/** Each agent's last report version, shown or passed over. */
	seen: Map<string, number>;
	/** Each agent's first report version a doc event announced: that one and later ones came after Main followed, so none is read quietly. */
	announced: Map<string, number>;
	/** A first snapshot arrived: later ones follow a gap in the events, and what changed in it is new. */
	started: boolean;
}

export const newReportWatch = (): ReportWatch => ({ agents: new Map(), seen: new Map(), announced: new Map(), started: false });

const agentName = (labels: unknown): string | undefined => {
	const name = (labels as Record<string, unknown> | null | undefined)?.[AGENT_LABEL];
	return typeof name === "string" && name ? name : undefined;
};

/**
 * Takes one line of `hc events --children-of <Main> --doc factory.report.*` and returns the report
 * documents to read because of it.
 */
export function onEvent(watch: ReportWatch, record: any): Read[] {
	// A snapshot: every child, at the start and again after events were missed.
	if (Array.isArray(record?.terminals)) {
		const quiet = !watch.started;
		watch.started = true;
		watch.agents.clear();
		for (const terminal of record.terminals) {
			const name = agentName(terminal?.labels);
			if (name && typeof terminal.address === "string") watch.agents.set(terminal.address, name);
		}
		for (const terminal of watch.seen.keys()) if (!watch.agents.has(terminal)) watch.seen.delete(terminal);
		return [...watch.agents.keys()].map((terminal) => ({ terminal, doc: reportDoc(terminal), quiet }));
	}

	if (record?.method !== "event") return [];
	const { type, terminal, data } = record.params ?? {};
	switch (type) {
		case "created":
		case "labels": {
			const name = agentName(data?.labels);
			if (name) watch.agents.set(terminal, name);
			else watch.agents.delete(terminal);
			return [];
		}
		case "removed":
			watch.agents.delete(terminal);
			watch.seen.delete(terminal);
			watch.announced.delete(terminal);
			return [];
		case "doc": {
			const name = typeof data?.name === "string" ? data.name : "";
			const from = name.startsWith(REPORT_DOC) ? name.slice(REPORT_DOC.length) : "";
			// Every report in the core comes by; only this Pi's agents' count.
			if (!watch.agents.has(from)) return [];
			if (!watch.announced.has(from) && typeof data.version === "number") watch.announced.set(from, data.version);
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

/** How each state reads: in the note the person sees, and in the message to Main's model. */
const STATE_WORDS: Record<ReportState, { note: string; message: string }> = {
	done: { note: "is done", message: "is done" },
	stuck: { note: "is stuck", message: "is stuck and needs the person" },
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
 */
export function reportMessage(note: Note): { customType: string; content: string; display: false; details: Note } {
	const { agent, state, text, terminal } = note;
	const body = text.trim() || "(no text)";
	return {
		customType: REPORT_MESSAGE,
		content: `Report from ${agent}, an agent the person started with /agent beside you (terminal ${terminal}); it ${STATE_WORDS[state].message}:\n\n${body}`,
		display: false,
		details: note,
	};
}
