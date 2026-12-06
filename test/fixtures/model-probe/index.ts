/**
 * For tests: a model that answers nothing and costs nothing. `--model probe/probe` selects it; it
 * points at a closed local port, so every request fails at once. Before each request, one note
 * shows what the model would have been sent: each user and custom message, as JSON
 * `[{ role, text }]`.
 */
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

export const PROBE_NOTE = "model-probe:";

export default function (pi: ExtensionAPI) {
	pi.registerProvider("probe", {
		name: "Probe",
		baseUrl: "http://127.0.0.1:9/v1",
		apiKey: "probe",
		api: "openai-completions",
		models: [
			{
				type: "chat",
				id: "probe",
				name: "Probe",
				reasoning: false,
				input: ["text"],
				cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
				contextWindow: 128000,
				maxTokens: 1024,
			},
		],
	});

	pi.on("context", (event, ctx) => {
		const sent = event.messages
			.filter((message) => message.role === "user" || message.role === "custom")
			.map((message) => {
				const content = (message as { content: unknown }).content;
				const text = typeof content === "string" ? content : (content as { type: string; text?: string }[]).map((part) => part.text ?? "").join("");
				return { role: message.role, text };
			});
		ctx.ui.notify(`${PROBE_NOTE}${JSON.stringify(sent)}`, "info");
	});
}
