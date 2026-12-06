/**
 * For tests: `/tools-probe` shows, as one note, the tools this Pi gives its model, comma-separated.
 */
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

export default function (pi: ExtensionAPI) {
	pi.registerCommand("tools-probe", {
		description: "Show the tools the model has.",
		handler: async (_args, ctx) => ctx.ui.notify(pi.getActiveTools().sort().join(","), "info"),
	});
}
