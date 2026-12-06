/**
 * /split - branch the current conversation into a new pi running in a new Herdr pane.
 *
 * 1. Pick the point to branch from in pi's session tree (the latest message is preselected).
 * 2. Write a new session file containing the path up to that point, then a notice
 *    telling the agent it is a split of a conversation that is still running.
 * 3. Seed claude-bridge state so claude-bridge models fork the parent's Claude Code
 *    session instead of re-importing the whole history uncached.
 * 4. Split the current Herdr pane and start `pi --session <new file>` in it, in this
 *    folder with this pi's PATH. Focus stays here; a pane whose pi fails is closed.
 *
 * The current conversation is never touched: it keeps running while the split starts.
 *
 * Usage: /split [right|down] ["title"] [first message] | /split --help
 */
import {
	type ExtensionAPI,
	type ExtensionCommandContext,
	type SessionEntry,
	SessionManager,
	TreeSelectorComponent,
} from "@earendil-works/pi-coding-agent";
import { Box, Text, truncateToWidth, wrapTextWithAnsi } from "@earendil-works/pi-tui";
import { existsSync } from "node:fs";
import { basename } from "node:path";
import { seedBridgeState } from "./bridge.ts";
import { detectHerdr, findExecutable, formatCommand, openPane, type PaneLaunch, type SplitDirection } from "./herdr.ts";

const NOTICE_TYPE = "split-notice";
const PREVIEW_CHARS = 120;

/** Opening quote -> closing quote accepted around a title. */
const QUOTES: Record<string, string> = { '"': '"', "'": "'", "“": "”", "‘": "’" };
const HELP_FLAGS = new Set(["--help", "-h"]);

/** Parsed `/split [right|down] ["title"] [first message]`. */
interface SplitArgs {
	direction: SplitDirection;
	title?: string;
	message?: string;
}

/**
 * Only a leading direction and a quoted title are tokenized. The rest is the first
 * message, kept verbatim, so it needs no escaping. `--` starts the message early, for
 * a message that begins with "right", "down", a quote or "-".
 */
function parseArgs(raw: string): SplitArgs {
	let rest = raw.trim();
	let direction: SplitDirection = "right";
	const messageAfter = (text: string) => {
		const message = text.replace(/^--(\s+|$)/, "").trim();
		return message || undefined;
	};
	if (/^--(\s|$)/.test(rest)) return { direction, message: messageAfter(rest) };

	const word = /^(right|down)(?=\s|$)/i.exec(rest);
	if (word) {
		direction = word[1].toLowerCase() as SplitDirection;
		rest = rest.slice(word[0].length).trim();
	}
	let title: string | undefined;
	const closing = QUOTES[rest[0] ?? ""];
	if (closing) {
		const end = rest.indexOf(closing, 1);
		if (end < 0) throw new Error(`The title is missing its closing ${closing}`);
		title = rest.slice(1, end).trim();
		if (!title) throw new Error("The title is empty");
		rest = rest.slice(end + 1);
	}
	return { direction, title, message: messageAfter(rest) };
}

type Theme = ExtensionCommandContext["ui"]["theme"];

/**
 * Printed with notify("info"), which only adds a line to the chat view: nothing is
 * written to the session and no agent turn starts. Every segment is styled explicitly
 * because notify wraps the whole text in "dim" and inner colors would reset it.
 */
function helpText(theme: Theme): string {
	const title = (s: string) => theme.fg("accent", theme.bold(s));
	const heading = (s: string) => theme.fg("text", theme.bold(s));
	const cmd = (s: string) => theme.fg("accent", s);
	const body = (s: string) => theme.fg("muted", s);
	const row = (left: string, right: string, width: number) => `  ${cmd(left.padEnd(width))}  ${body(right)}`;

	return [
		`${title("/split")}${body(" - branch this conversation into a new pi in a new Herdr pane")}`,
		"",
		heading("Usage"),
		`  ${cmd('/split [right|down] ["title"] [first message]')}`,
		`  ${cmd("/split --help")}`,
		"",
		heading("Arguments (all optional, in this order)"),
		row("right | down", "open the split to the right (default) or below this pane", 15),
		row('"title"', "name the split's session and its Herdr pane (in quotes)", 15),
		row("first message", "the split's first prompt: it starts working on it right away", 15),
		row("--", "start the message here, e.g. when it begins with right, down or -", 15),
		row("--help, -h", "show this guide, without sending anything to the agent", 15),
		"",
		heading("What happens"),
		body("  1. Pick where to branch in the session tree (the same view as /tree); the"),
		body("     latest message is preselected. Type to search. The split gets everything"),
		body("     up to and including that entry, plus the results of its tool calls."),
		body("  2. A new pane opens beside this one and starts pi on that copy, in this folder,"),
		body("     with the same model and thinking level. Focus stays here."),
		body("     claude-bridge models continue from this conversation's prompt cache."),
		body("  3. The split's agent is told this conversation is still running: it ignores"),
		body("     earlier requests, re-reads files before editing them, and acts only on what"),
		body("     you ask from here on: your first message, or your next one if you gave none."),
		body("  Without a title, the split is named after this conversation, plus \"(split)\"."),
		body("  This conversation keeps running and is not changed."),
		body("  If pi fails to start, the new pane is closed and the session file is kept."),
		body("  Outside Herdr, /split prints the pi command to start the split yourself."),
		"",
		heading("Examples"),
		row("/split", "split to the right, then pick the message", 44),
		row("/split down", "split below this pane", 44),
		row('/split "Flaky tests"', "name the split and its pane", 44),
		row("/split why does the login test fail?", "split and ask right away", 44),
		row('/split down "Docs" update the README for /split', "all together", 44),
		row("/split -- right-align the table headers", "a message starting with \"right\"", 44),
	].join("\n");
}

const TITLE_EXAMPLE = '"Flaky tests"';

/**
 * Hints while the arguments are typed: the next optional part, and examples to insert
 * with Tab. Free text (the first message) gets no menu, so Enter runs the command; so
 * does a menu-free prefix that is already complete.
 */
function argumentCompletions(prefix: string) {
	const item = (value: string, label: string, description: string) => ({ value, label, description });
	const typed = prefix.trimStart();
	if (typed === "") {
		return [
			item("right", "right", "open the split to the right (default)"),
			item("down", "down", "open the split below this pane"),
			item(TITLE_EXAMPLE, '"title"', "name the split's session and pane"),
			item("why does ", "first message", "start the split working on a prompt right away"),
			item("--help", "--help", "show the /split guide here, without sending anything to the agent"),
		];
	}
	if (/^--?h?e?l?p?$/.test(typed) && typed !== "--help" && typed !== "--") {
		return [item("--help", "--help", "show the /split guide here, without sending anything to the agent")];
	}
	const direction = /^(right|down)(\s*)$/i.exec(typed);
	if (direction) {
		if (!direction[2]) return null; // complete word: Enter splits
		return [
			item(`${typed}${TITLE_EXAMPLE}`, '"title"', "name the split's session and pane"),
			item(`${typed}why does `, "first message", "start the split working on a prompt right away"),
		];
	}
	for (const word of ["right", "down"]) {
		if (word.startsWith(typed.toLowerCase()) && word !== typed.toLowerCase()) {
			return [item(word, word, word === "right" ? "open the split to the right (default)" : "open the split below this pane")];
		}
	}
	// An open title: offer to close it.
	const titleStart = /^(?:(?:right|down)\s+)?(["'“‘])/i.exec(typed);
	if (titleStart) {
		const closing = QUOTES[titleStart[1]];
		const afterOpen = typed.slice(titleStart[0].length);
		if (!afterOpen.includes(closing) && afterOpen.trim()) {
			return [item(`${typed}${closing} `, "close the title", "then type the first message, or press Enter")];
		}
	}
	return null;
}

interface SplitNoticeDetails {
	parentSessionId: string;
	parentSessionFile: string;
	branchedFromEntryId: string;
}

/** A tool call whose result is not on the copied path. */
interface PendingCall {
	id: string;
	name: string;
}

/** Where the copy ends, and calls that still need a placeholder result there. */
interface Cut {
	cutId: string;
	pending: PendingCall[];
}

function textOf(content: unknown): string {
	if (typeof content === "string") return content;
	if (!Array.isArray(content)) return "";
	return content
		.filter((block) => block?.type === "text" && typeof block.text === "string")
		.map((block) => block.text as string)
		.join(" ");
}

function preview(text: string): string {
	const flat = text.replace(/\s+/g, " ").trim();
	return flat.length > PREVIEW_CHARS ? `${flat.slice(0, PREVIEW_CHARS - 1)}…` : flat;
}

/** Entries that never reach the model, so they don't separate a tool call from its results. */
const CONTEXT_TRANSPARENT = new Set(["thinking_level_change", "model_change", "usage", "custom", "label", "session_info"]);

/**
 * Tool calls of the last assistant message on `path` that have no result after it.
 * Errored and aborted turns are dropped from model context by pi, so they have none.
 */
function pendingCalls(path: SessionEntry[]): PendingCall[] {
	const answered = new Set<string>();
	for (let i = path.length - 1; i >= 0; i--) {
		const entry = path[i];
		if (CONTEXT_TRANSPARENT.has(entry.type)) continue;
		if (entry.type !== "message") return [];
		const message = entry.message as {
			role: string;
			toolCallId?: string;
			stopReason?: string;
			content?: unknown;
		};
		if (message.role === "toolResult") {
			if (message.toolCallId) answered.add(message.toolCallId);
			continue;
		}
		if (message.role === "system") continue;
		if (message.role !== "assistant" || message.stopReason === "error" || message.stopReason === "aborted") return [];
		return (Array.isArray(message.content) ? message.content : [])
			.filter((block: any) => block?.type === "toolCall" && !answered.has(String(block.id)))
			.map((block: any) => ({ id: String(block.id), name: String(block.name) }));
	}
	return [];
}

/**
 * Anthropic (and Claude Code behind claude-bridge) rejects a tool call without its result.
 * If the picked entry leaves calls open, extend the copy over the results that exist in
 * the tree (preferring the active branch). Calls with no result anywhere (still running
 * in Main, or interrupted) get a placeholder result in the split only.
 */
function resolveCut(sm: ExtensionCommandContext["sessionManager"], entryId: string): Cut {
	const active = new Set(sm.getBranch().map((entry) => entry.id));
	const children = new Map<string, SessionEntry[]>();
	for (const entry of sm.getEntries()) {
		if (entry.parentId) children.set(entry.parentId, [...(children.get(entry.parentId) ?? []), entry]);
	}
	let cutId = entryId;
	let pending = pendingCalls(sm.getBranch(cutId));
	while (pending.length > 0) {
		const open = new Set(pending.map((call) => call.id));
		const next = (children.get(cutId) ?? [])
			.filter((child) => {
				if (CONTEXT_TRANSPARENT.has(child.type)) return true;
				const message = child.type === "message" ? (child.message as { role: string; toolCallId?: string }) : undefined;
				return message?.role === "toolResult" && !!message.toolCallId && open.has(message.toolCallId);
			})
			.sort((a, b) => Number(active.has(b.id)) - Number(active.has(a.id)) || b.timestamp.localeCompare(a.timestamp))[0];
		if (!next) break;
		cutId = next.id;
		pending = pendingCalls(sm.getBranch(cutId));
	}
	return { cutId, pending };
}

/** The latest user message or text reply on the active branch: where the picker opens. */
function latestMessageId(branch: SessionEntry[]): string | undefined {
	return branch.findLast((entry) => {
		if (entry.type !== "message") return false;
		const message = entry.message as { role: string; content: unknown };
		return (message.role === "user" || message.role === "assistant") && textOf(message.content).trim().length > 0;
	})?.id;
}

/** pi's own /tree selector: every branch, search and filters. Resolves to the picked entry ID. */
async function pickEntry(ctx: ExtensionCommandContext): Promise<string | undefined> {
	const tree = ctx.sessionManager.getTree();
	const leafId = ctx.sessionManager.getLeafId();
	const initial = latestMessageId(ctx.sessionManager.getBranch());

	if (ctx.mode !== "tui") {
		// No custom components outside the terminal UI: offer the active branch's messages.
		const messages = ctx.sessionManager.getBranch().filter((entry) => entry.type === "message" && textOf((entry.message as any).content).trim());
		const labels = messages
			.map((entry, index) => {
				const message = entry.type === "message" ? (entry.message as { role: string; content: unknown }) : undefined;
				return `${index + 1}. ${message?.role === "user" ? "You" : "Agent"}: ${preview(textOf(message?.content))}`;
			})
			.reverse();
		const choice = await ctx.ui.select("Split from which message?", labels);
		return choice ? messages[Number.parseInt(choice, 10) - 1]?.id : undefined;
	}

	return ctx.ui.custom<string | undefined>((tui, theme, _keybindings, done) => {
		const selector = new TreeSelectorComponent(
			tree,
			leafId,
			Math.max(5, tui.terminal.rows - 4),
			(entryId) => done(entryId),
			() => done(undefined),
			undefined,
			initial,
		);
		const hint = `${theme.fg("accent", theme.bold("Split from…"))}${theme.fg(
			"dim",
			"  The split gets everything up to and including the selected entry. Enter: split here · Esc: cancel",
		)}`;
		return {
			render: (width: number) => {
				const w = Math.max(1, width);
				return [...wrapTextWithAnsi(hint, w), ...selector.render(width)].map((line) => truncateToWidth(line, w));
			},
			invalidate: () => selector.invalidate(),
			handleInput: (data: string) => {
				selector.handleInput(data);
				tui.requestRender();
			},
			get focused() {
				return selector.focused;
			},
			set focused(value: boolean) {
				selector.focused = value;
			},
		};
	});
}

function noticeText(parentSessionId: string): string {
	return [
		"[Split conversation]",
		"",
		`This conversation was split off from another conversation (pi session ${parentSessionId}) that is still running in a separate terminal pane.`,
		"Everything above this message is history copied from that conversation at the moment of the split.",
		"",
		"- Treat the earlier messages as background context only.",
		"  Do not continue, resume, or re-execute any request, plan, or pending task from them.",
		"  The original conversation owns that work and is probably carrying it out right now.",
		"- Act only on messages the user sends after this notice. If there is none yet, wait for one.",
		"- Another agent is probably changing files in the same working directory at the same time.",
		"  Do not assume files still match what you read earlier: re-read a file right before editing it.",
		"  Keep edits scoped to what is asked here, and never revert, overwrite, or clean up changes you did not make.",
		"  Avoid whole-tree git operations (commit -a, add -A, stash, reset, checkout, clean) unless the user explicitly asks.",
	].join("\n");
}

/** Build the split session file next to the parent's. Returns its path and ID. */
function writeSplitSession(
	parentSessionFile: string,
	pickedId: string,
	cut: Cut,
	model: { provider: string; id: string } | undefined,
	thinkingLevel: string,
	sessionName: string | undefined,
): { file: string; id: string } {
	const manager = SessionManager.open(parentSessionFile);
	const parentSessionId = manager.getSessionId();
	const file = manager.createBranchedSession(cut.cutId);
	if (!file) throw new Error("the current session is not persisted");

	for (const call of cut.pending) {
		manager.appendMessage({
			role: "toolResult",
			toolCallId: call.id,
			toolName: call.name,
			content: [
				{
					type: "text",
					text: "No result in this split: this call had not finished in the original conversation when it was split. The original conversation is handling it.",
				},
			],
			isError: true,
			timestamp: Date.now(),
		});
	}

	// Continue on the model and thinking level in use now, not the one recorded at the cut.
	const restored = manager.buildSessionContext();
	if (model && (restored.model?.provider !== model.provider || restored.model?.modelId !== model.id)) {
		manager.appendModelChange(model.provider, model.id);
	}
	if (restored.thinkingLevel !== thinkingLevel) manager.appendThinkingLevelChange(thinkingLevel);

	const details: SplitNoticeDetails = { parentSessionId, parentSessionFile, branchedFromEntryId: pickedId };
	manager.appendCustomMessageEntry(NOTICE_TYPE, noticeText(parentSessionId), true, details);
	if (sessionName) manager.appendSessionInfo(sessionName);

	return { file, id: manager.getSessionId() };
}

/**
 * The program this pi is running, so the split gets the same version. Looking `pi` up on
 * PATH can find a different install (e.g. a global npm pi ahead of the managed one).
 */
function currentPiCommand(): string[] {
	const script = process.argv[1];
	// node/bun running pi's script (the managed launcher runs node_modules/.bin/pi, which has no extension).
	if (script && existsSync(script) && /^(node|nodejs|bun)(\.exe)?$/i.test(basename(process.execPath))) {
		return [process.execPath, script];
	}
	if (/^pi(\.exe)?$/i.test(basename(process.execPath))) return [process.execPath]; // single-binary build
	return [findExecutable("pi") ?? "pi"];
}

/** Start the same pi in the new pane: this program, this PATH, and this pi's agent dir. */
function piLaunch(cwd: string, sessionFile: string, args: SplitArgs): PaneLaunch {
	const env: Record<string, string> = {};
	for (const key of ["PATH", "PI_CODING_AGENT_DIR", "PI_MANAGED_INSTALL_ROOT"]) {
		const value = process.env[key];
		if (value) env[key] = value;
	}
	return {
		cwd,
		env,
		argv: [...currentPiCommand(), "--session", sessionFile],
		message: args.message,
		paneName: args.title,
	};
}

/** Session IDs are time-ordered, so their start is shared by sessions made close together. */
const shortId = (id: string) => id.slice(-8);

export default function (pi: ExtensionAPI) {
	/** One split at a time: a second /split while one is starting is refused. */
	let splitting = false;

	pi.registerMessageRenderer(NOTICE_TYPE, (message, { expanded, outputPad }, theme) => {
		const details = message.details as SplitNoticeDetails | undefined;
		const box = new Box(outputPad, 1, (s) => theme.bg("customMessageBg", s));
		const title = `${theme.fg("accent", theme.bold("⑂ Split conversation"))}${
			details ? theme.fg("dim", `  from session …${shortId(details.parentSessionId)}`) : ""
		}`;
		const body = expanded
			? theme.fg("muted", String(message.content))
			: theme.fg(
					"muted",
					"The original conversation keeps running in another pane. The agent was told not to act on earlier messages and that files may change under it.",
				);
		box.addChild(new Text(`${title}\n${body}`, 0, 0));
		return box;
	});

	async function split(args: SplitArgs, ctx: ExtensionCommandContext): Promise<void> {
		const parentSessionFile = ctx.sessionManager.getSessionFile();
		if (!parentSessionFile) {
			ctx.ui.notify("/split needs a saved session; this one is ephemeral or has no messages yet.", "error");
			return;
		}
		if (ctx.sessionManager.getTree().length === 0) {
			ctx.ui.notify("Nothing to split yet: the conversation has no messages.", "warning");
			return;
		}

		const pickedId = await pickEntry(ctx);
		if (!pickedId) return;
		if (ctx.sessionManager.getSessionFile() !== parentSessionFile) {
			ctx.ui.notify("The conversation was switched while the picker was open; nothing was split.", "warning");
			return;
		}

		const cut = resolveCut(ctx.sessionManager, pickedId);
		let created: { file: string; id: string };
		try {
			created = writeSplitSession(
				parentSessionFile,
				pickedId,
				cut,
				ctx.model ? { provider: ctx.model.provider, id: ctx.model.id } : undefined,
				pi.getThinkingLevel(),
				args.title ?? (pi.getSessionName() ? `${pi.getSessionName()} (split)` : undefined),
			);
		} catch (error) {
			ctx.ui.notify(`Split failed: ${error instanceof Error ? error.message : String(error)}`, "error");
			return;
		}

		seedBridgeState(ctx.sessionManager.getSessionId(), created.id);

		const manual = formatCommand(["pi", "--session", created.file, ...(args.message ? ["--", args.message] : [])]);
		if (!detectHerdr()) {
			ctx.ui.notify(`Not running inside Herdr. Start the split yourself:\n${manual}`, "warning");
			return;
		}

		ctx.ui.setStatus("split", "Split: opening pane…");
		try {
			const opened = await openPane(pi, piLaunch(ctx.cwd, created.file, args), args.direction);
			if (!opened.ok) {
				ctx.ui.notify(`Split session saved, but the pane did not start: ${opened.error}\nStart it yourself:\n${manual}`, "error");
				return;
			}
		} finally {
			ctx.ui.setStatus("split", undefined);
		}
		const what = args.title ? `Split "${args.title}"` : "Split";
		const where = args.direction === "down" ? "below" : "beside";
		const working = args.message ? "; it is working on your first message" : "";
		ctx.ui.notify(`${what} opened ${where} this pane (session …${shortId(created.id)})${working}.`, "info");
	}

	pi.registerCommand("split", {
		// pi doesn't forward argumentHint for extension commands, so the examples live here.
		description: 'Branch into a new Herdr pane. e.g. /split, /split down "Tests" fix the flaky test, /split --help',
		getArgumentCompletions: argumentCompletions,
		handler: async (raw, ctx) => {
			if (HELP_FLAGS.has(raw.trim().toLowerCase())) {
				if (ctx.hasUI) ctx.ui.notify(helpText(ctx.ui.theme), "info");
				else process.stdout.write(`${helpText(ctx.ui.theme)}\n`);
				return;
			}
			let args: SplitArgs;
			try {
				args = parseArgs(raw);
			} catch (error) {
				ctx.ui.notify(`${error instanceof Error ? error.message : String(error)}. Run /split --help for usage.`, "warning");
				return;
			}
			if (splitting) {
				ctx.ui.notify("A split is already starting; wait for it to finish.", "warning");
				return;
			}
			splitting = true;
			try {
				await split(args, ctx);
			} finally {
				splitting = false;
			}
		},
	});
}
