// The server's own copy of the vault. GitHub is where it meets the Mac and the phone.
import { execFile } from "node:child_process";
import { existsSync } from "node:fs";

export class Busy extends Error {}

export class Repo {
	private fetched = 0;
	/** Runs git jobs one at a time. */
	private line: Promise<unknown> = Promise.resolve();

	constructor(
		readonly dir: string,
		private url: string,
		private branch: string,
		private token: string,
	) {}

	private git(...args: string[]): Promise<string> {
		// The token goes in the environment, so it never shows in a process list, a URL or .git/config.
		const auth = this.token ? { GIT_CONFIG_COUNT: "1", GIT_CONFIG_KEY_0: "http.https://github.com/.extraheader", GIT_CONFIG_VALUE_0: `Authorization: Basic ${Buffer.from(`x-access-token:${this.token}`).toString("base64")}` } : {};
		return new Promise((ok, no) =>
			execFile("git", args, { cwd: existsSync(this.dir) ? this.dir : undefined, timeout: 20_000, maxBuffer: 1 << 26, env: { ...process.env, ...auth, GIT_TERMINAL_PROMPT: "0" } }, (e, out) => (e ? no(new Error(`git ${args[0]} failed`)) : ok(out.trim()))),
		);
	}

	async open(): Promise<void> {
		if (!existsSync(`${this.dir}/.git`)) await this.git("clone", "-q", "--depth", "50", "--branch", this.branch, this.url, this.dir);
		await this.git("config", "user.name", "Claude");
		// Cambot's note watcher ignores this address, so these commits don't wake it.
		await this.git("config", "user.email", "noreply@anthropic.com");
		this.fetched = Date.now();
	}

	run<T>(job: () => Promise<T>): Promise<T> {
		const next = this.line.then(job);
		this.line = next.catch(() => undefined);
		return next;
	}

	/** Match GitHub. Only call when nothing is waiting to be pushed, which is always true between jobs. */
	async refresh(maxAge = 0): Promise<void> {
		if (Date.now() - this.fetched < maxAge) return;
		await this.git("fetch", "-q", "origin", this.branch);
		await this.reset();
		this.fetched = Date.now();
	}

	async reset(): Promise<void> {
		await this.git("reset", "-q", "--hard", `origin/${this.branch}`);
		await this.git("clean", "-fdq");
	}

	/** Save what changed. If another device pushed first, go on top of it, and never over it. */
	async save(message: string): Promise<boolean> {
		await this.git("add", "-A");
		if (!(await this.git("status", "--porcelain"))) return false;
		await this.git("commit", "-q", "-m", `cambot: ${message.replace(/\s+/g, " ").slice(0, 100)}`);
		for (let i = 0; i < 3; i++) {
			try {
				await this.git("push", "-q", "origin", `HEAD:${this.branch}`);
				return true;
			} catch {
				await this.git("fetch", "-q", "origin", this.branch);
				try {
					await this.git("rebase", "-q", `origin/${this.branch}`);
				} catch {
					await this.git("rebase", "--abort").catch(() => "");
					throw new Busy("The same note was being changed on another device, so nothing was saved. Try again.");
				}
			}
		}
		throw new Error("GitHub didn't accept the change, so nothing was saved.");
	}
}
