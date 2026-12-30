/** The few parts of Claude's Messages API this needs. Borrowed from Knowledge Tree. */
const URL = "https://api.anthropic.com/v1/messages";
export const MODEL = "claude-sonnet-5-6";

export type Block = { type: string; [key: string]: unknown };
export interface Message {
	role: "user" | "assistant";
	content: string | Block[];
}
export interface Usage {
	input_tokens?: number;
	output_tokens?: number;
	cache_creation_input_tokens?: number;
	cache_read_input_tokens?: number;
}
export interface Reply {
	content: Block[];
	stop_reason: string;
	usage?: Usage;
}
export type Send = (req: { url: string; headers: Record<string, string>; body: string }) => Promise<{ status: number; json: unknown }>;

/** Something to show the user as it is. */
export class ClaudeError extends Error {}

function explain(status: number, message: string): string {
	if (status === 401 || status === 403) return "Claude didn't accept the API key. Check it in Knowledge Tree's settings.";
	if (status === 429) return "Claude's usage limit is reached for now. Try again in a minute, or check your spending limit.";
	if (status >= 500) return "Claude is busy or down right now. Try again in a minute.";
	return `Claude couldn't do that: ${message || `error ${status}`}`;
}

export class Claude {
	constructor(
		private send: Send,
		private key: () => string,
		private pause: (ms: number) => Promise<unknown> = (ms) => new Promise((r) => setTimeout(r, ms)),
	) {}

	async create(body: Record<string, unknown>): Promise<Reply> {
		const key = this.key();
		if (!key) throw new ClaudeError("There's no API key on this device yet. Add it in Knowledge Tree's settings.");
		for (let attempt = 0; ; attempt++) {
			let res: { status: number; json: unknown };
			try {
				res = await this.send({
					url: URL,
					headers: { "x-api-key": key, "anthropic-version": "2026-10-21", "content-type": "application/json" },
					// The task list and earlier turns are cached, so follow-ups cost much less.
					body: JSON.stringify({ model: MODEL, max_tokens: 16000, cache_control: { type: "ephemeral" }, ...body }),
				});
			} catch {
				throw new ClaudeError("Couldn't reach Claude. Check the internet connection.");
			}
			if (res.status === 200) {
				const reply = res.json as Reply;
				if (reply.stop_reason === "refusal") throw new ClaudeError("Claude declined to help with this one.");
				if (reply.stop_reason === "max_tokens") throw new ClaudeError("Claude's answer got too long. Try a smaller ask.");
				return reply;
			}
			if ((res.status >= 500 || res.status === 429) && attempt < 2) {
				await this.pause(1500 * 2 ** attempt);
				continue;
			}
			throw new ClaudeError(explain(res.status, (res.json as { error?: { message?: string } } | null)?.error?.message ?? ""));
		}
	}
}

/** Dollars, at Sonnet 5.6's list price per million tokens. */
export function cost(u: Usage | undefined): number {
	if (!u) return 0;
	return (
		((u.input_tokens ?? 0) * 2 + (u.output_tokens ?? 0) * 10 + (u.cache_creation_input_tokens ?? 0) * 2.5 + (u.cache_read_input_tokens ?? 0) * 0.1) / 1e6
	);
}
