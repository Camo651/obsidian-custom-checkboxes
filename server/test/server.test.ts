import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { createServer, request } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { auth, type OAuthClientProvider } from "@modelcontextprotocol/sdk/client/auth.js";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import type { OAuthTokens } from "@modelcontextprotocol/sdk/shared/auth.js";
import { today } from "../../src/cambot/vault";
import { makeApp } from "../src/app";
import { CLAUDE } from "../src/auth";
import { editFrontmatter } from "../src/obsidian";
import { Repo } from "../src/repo";
import { Store } from "../src/store";
import { Cambot } from "../src/tools";

const BACK = "https://claude.ai/api/mcp/auth_callback";
const sh = (cwd: string, ...a: string[]) => execFileSync("git", ["-c", "user.name=Matt", "-c", "user.email=m@example.com", ...a], { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
const task = (id: string, title: string, more = "") => `---\ntaskId: ${id}\ntitle: "${title}"\nstatus: open\nscheduled:${more}\nproject: "[[Workshop]]"\nblockedBy: []\ndateCreated: 2026-12-30\ntags:\n  - task\n---\nKeep me.\n`;

async function world() {
	const dir = mkdtempSync(path.join(tmpdir(), "cambot-"));
	const mac = path.join(dir, "mac");
	const hub = path.join(dir, "hub.git");
	const files: Record<string, string> = {
		"Tasks/Pick up plywood.md": task("t-ply", "Pick up plywood", ` ${today()}`),
		"Tasks/Sell the planer.md": task("t-sell", "Sell the planer"),
		"Tasks/Call the vet.md": task("t-vet", "Call the vet"),
		"Tasks/Sort the wall.md": task("t-wall", "Sort the wall"),
		"Tasks/Paint the case.md": task("t-paint", "Paint the case"),
		"Projects/Workshop.md": "---\ntype: project\nstatus: active\n---\nSee [[Sell the planer]].\n",
		[`Daily/${today()}.md`]: "## Todo\n\n## Thoughts\nMine.\n",
		".obsidian/daily-notes.json": '{"folder":"Daily","format":"YYYY-MM-DD"}',
		".bot/Rules.md": "Be kind.",
	};
	for (const [p, t] of Object.entries(files)) {
		mkdirSync(path.dirname(path.join(mac, p)), { recursive: true });
		writeFileSync(path.join(mac, p), t);
	}
	sh(mac, "init", "-q", "-b", "main");
	sh(mac, "add", "-A");
	sh(mac, "commit", "-qm", "start");
	sh(dir, "clone", "-q", "--bare", mac, hub);
	sh(mac, "remote", "add", "origin", hub);
	const repo = new Repo(path.join(dir, "server"), hub, "main", "");
	await repo.open();
	const store = new Store(path.join(dir, "data"));
	const bot = new Cambot(repo, store);
	const onHub = (p: string) => sh(hub, "show", `main:${p}`);
	return { dir, mac, hub, bot, store, repo, onHub };
}
const edit = (...update: [string, string, string][]) => ({ create: [], append: [], update: update.map(([task, field, value]) => ({ task, field: field as "status", value })) });
const fresh = { title: "", scheduled: "", complete_by: "", project: "", estimate: "", body: "" };

test("a change reaches GitHub, touches only what changed, and undo puts it back", async () => {
	const w = await world();
	const before = w.onHub("Tasks/Sell the planer.md");
	assert.match(await w.bot.apply(edit(["t-sell", "status", "done"])), /^Done: Sell the planer/);
	const after = w.onHub("Tasks/Sell the planer.md");
	assert.match(after, /status: done/);
	assert.match(after, /project: "\[\[Workshop\]\]"\nblockedBy: \[\]\ndateCreated: 2026-12-30/);
	assert.match(after, /Keep me\./);
	assert.match(sh(w.hub, "log", "-1", "--format=%ae %s", "main"), /^noreply@anthropic\.com cambot: /);
	assert.match(await w.bot.undo(), /Undone: Sell the planer/);
	assert.match(w.onHub("Tasks/Sell the planer.md"), /status: open/);
	assert.doesNotMatch(w.onHub("Tasks/Sell the planer.md"), /completedDate/);
	assert.ok(before.length > 0);
});

test("new tasks, notes added to today, and a rename that keeps links working", async () => {
	const w = await world();
	const out = await w.bot.apply({ create: [{ ...fresh, title: "Swap the feet", project: "Workshop", scheduled: today() }], update: [{ task: "t-sell", field: "title", value: "Give away the planer" }], append: [{ note: "today", heading: "Thoughts", text: "Feet are odd." }] });
	assert.equal(out.match(/^Done/gm)?.length, 3, out);
	assert.match(w.onHub("Tasks/Swap the feet.md"), /project: "\[\[Workshop\]\]"/);
	assert.match(w.onHub(`Daily/${today()}.md`), /Mine\.\nFeet are odd\./);
	assert.match(w.onHub("Projects/Workshop.md"), /\[\[Give away the planer\]\]/);
});

test("four tasks wait for a yes, even in pieces", async () => {
	const w = await world();
	const out = await w.bot.apply(edit(["t-sell", "status", "done"], ["t-vet", "status", "done"], ["t-wall", "status", "done"], ["t-paint", "status", "done"]));
	assert.match(out, /^NOT done yet/);
	assert.match(w.onHub("Tasks/Call the vet.md"), /status: open/);
	const id = /plan "(\w+)"/.exec(out)![1];
	assert.equal((await w.bot.confirm(id, ["t-vet"])).match(/^Done/gm)?.length, 3);
	assert.match(w.onHub("Tasks/Call the vet.md"), /status: open/);
	assert.match(await w.bot.confirm(id, []), /too old/);

	const v = await world();
	await v.bot.apply(edit(["t-sell", "status", "done"], ["t-vet", "status", "done"]));
	assert.match(await v.bot.apply(edit(["t-wall", "status", "done"], ["t-paint", "status", "done"])), /^NOT done yet/);
});

test("edits from the Mac are picked up and never written over", async () => {
	const w = await world();
	writeFileSync(path.join(w.mac, "Tasks/Call the vet.md"), task("t-vet", "Call the new vet"));
	sh(w.mac, "commit", "-qam", "mac");
	sh(w.mac, "push", "-q", "origin", "main");
	await w.bot.apply(edit(["t-vet", "status", "done"]));
	assert.match(w.onHub("Tasks/Call the vet.md"), /Call the new vet[\s\S]*status: done/);

	// Both change the same line at the same moment.
	const save = w.repo.save.bind(w.repo);
	w.repo.save = async (m) => {
		sh(w.mac, "pull", "-q", "--rebase", "origin", "main");
		writeFileSync(path.join(w.mac, "Tasks/Sort the wall.md"), task("t-wall", "Sort the wall").replace("status: open", "status: cancelled"));
		sh(w.mac, "commit", "-qam", "mac again");
		sh(w.mac, "push", "-q", "origin", "main");
		return save(m);
	};
	await assert.rejects(w.bot.apply(edit(["t-wall", "status", "done"])), /nothing was saved/);
	assert.match(w.onHub("Tasks/Sort the wall.md"), /status: cancelled/);
	w.repo.save = save;
	assert.match(await w.bot.list("all", "wall"), /cancelled/);
});

test("can't read outside the vault, or its settings", async () => {
	const w = await world();
	for (const p of ["../data/tokens.json", ".bot/../../data/tokens.md", ".obsidian/daily-notes.json", "/etc/passwd"]) assert.match(await w.bot.readNote(p), /^No note called/);
	assert.equal(await w.bot.readNote(".bot/Rules.md"), "Be kind.");
});

test("properties that don't change stay exactly as they were", () => {
	const text = "---\na: 'x'\nb:\nc: [one, two]\nd: 2026-12-30T10:00:00-05:00\n---\nbody\n";
	assert.equal(editFrontmatter(text, () => {}), text);
	assert.equal(editFrontmatter(text, (f) => void (f.b = "2026-01-01")), text.replace("b:", "b: 2026-01-01"));
});

const OWNER = 651651;
const SECRET = "k3J8vQ2pXz9LmT4wRb7Yc1NfHs6Dg5Ae0UoKiWq";
/** Claude's real page, as published. */
const PAGE = { client_id: CLAUDE, client_name: "Claude", client_uri: "https://claude.ai", redirect_uris: [BACK], grant_types: ["authorization_code", "refresh_token", "urn:ietf:params:oauth:grant-type:jwt-bearer"], response_types: ["code"], token_endpoint_auth_method: "none" };

/** GitHub, as whoever is signed in there. Everything else goes through. */
const github = { id: OWNER, login: "Camo651" };
const realFetch = globalThis.fetch;
globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
	const url = String(input instanceof Request ? input.url : input);
	if (url === "https://github.com/login/oauth/access_token") return Response.json({ access_token: "gho_secret_value", token_type: "bearer", scope: "" });
	if (url === "https://api.github.com/user") return Response.json({ ...github, name: "Matt", email: null, avatar_url: "" });
	if (url === "https://api.github.com/user/emails") return new Response("{}", { status: 404 });
	if (/github\.com/.test(url)) throw new Error(`unexpected ${url}`);
	// A fresh connection each time, since these tests restart the server on the same port.
	const headers = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined));
	headers.set("connection", "close");
	return realFetch(input, { ...init, headers });
}) as typeof fetch;

async function serve(w: Awaited<ReturnType<typeof world>>, more: { ownerId?: string; port?: number; secret?: string } = {}) {
	const http = createServer();
	await new Promise<void>((ok) => http.listen(more.port ?? 0, "127.0.0.1", ok));
	const url = `http://localhost:${(http.address() as AddressInfo).port}`;
	const fetched: string[] = [];
	const app = await makeApp({
		publicUrl: url, secret: more.secret ?? SECRET, github: { clientId: "gh-id", clientSecret: "gh-secret" }, ownerId: more.ownerId ?? String(OWNER), dataDir: path.join(w.dir, "data"), bot: w.bot, log: () => {},
		fetchClient: async (u) => (fetched.push(String(u)), Response.json(PAGE)),
	});
	http.on("request", app);
	return { url, fetched, port: (http.address() as AddressInfo).port, close: () => new Promise((ok) => (http.closeAllConnections(), http.close(ok))) };
}

/** Plain HTTP, because fetch won't let itself be mistaken for a person opening a page. */
const visit = (url: URL, body: string | undefined, headers: Record<string, string>) =>
	new Promise<Response>((ok, no) => {
		const req = request(url, { method: body == null ? "GET" : "POST", headers }, async (res) => {
			const h = new Headers();
			for (let i = 0; i < res.rawHeaders.length; i += 2) h.append(res.rawHeaders[i], res.rawHeaders[i + 1]);
			const text = Buffer.concat(await res.toArray()).toString();
			ok(new Response(text || null, { status: res.statusCode, headers: h }));
		});
		req.on("error", no);
		req.end(body);
	});

let visitors = 0;
/** A browser: keeps cookies, and stops at each redirect. */
function browser(origin: string) {
	const jar = new Map<string, string>();
	const ip = `203.0.113.${++visitors}`;
	return async (to: string, form?: Record<string, string>, from = origin) => {
		const res = await visit(new URL(to, origin), form && String(new URLSearchParams(form)), { cookie: [...jar].map(([k, v]) => `${k}=${v}`).join("; "), accept: "text/html", "x-real-ip": ip, "sec-fetch-mode": "navigate", ...(form ? { origin: from, "content-type": "application/x-www-form-urlencoded" } : {}) });
		for (const c of res.headers.getSetCookie()) {
			const [, k, v] = /^([^=]+)=([^;]*)/.exec(c)!;
			if (v && !/max-age=0/i.test(c)) jar.set(k, v);
			else jar.delete(k);
		}
		return res;
	};
}
const at = (r: Response) => r.headers.get("location")!;

/** Claude, using the official client: it finds the server, names itself, and swaps codes for passes. */
function claude(url: string) {
	let going = "";
	let verifier = "";
	let saved: OAuthTokens | undefined;
	const provider: OAuthClientProvider = {
		redirectUrl: BACK,
		clientMetadataUrl: CLAUDE,
		clientMetadata: { redirect_uris: [BACK], token_endpoint_auth_method: "none" },
		state: () => "s1",
		clientInformation: () => ({ client_id: CLAUDE }),
		tokens: () => saved,
		saveTokens: (t) => void (saved = t),
		redirectToAuthorization: (u) => void (going = u.href),
		saveCodeVerifier: (v) => void (verifier = v),
		codeVerifier: () => verifier,
	};
	return { provider, start: async () => (assert.equal(await auth(provider, { serverUrl: `${url}/mcp` }), "REDIRECT"), going), finish: (code: string) => auth(provider, { serverUrl: `${url}/mcp`, authorizationCode: code }), get tokens() { return saved; }, set tokens(t) { saved = t; } };
}

/** From Claude to GitHub and back, up to the page that asks. */
async function toConsent(url: string, go: ReturnType<typeof browser>, start: string) {
	const first = await go(start);
	const login = at(first) ?? assert.fail(`${start}\n${first.status} ${await first.text()}`);
	assert.match(login, /\/login\?/);
	const hub = new URL(at(await go(login)));
	assert.equal(hub.origin + hub.pathname, "https://github.com/login/oauth/authorize");
	assert.ok(!hub.searchParams.get("scope"));
	assert.equal(hub.searchParams.get("redirect_uri"), `${url}/auth/callback/github`);
	return at(await go(`/auth/callback/github?code=x&state=${encodeURIComponent(hub.searchParams.get("state")!)}`));
}
const call = (url: string, token?: string) => fetch(`${url}/mcp`, { method: "POST", headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream", ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }) });
const field = (html: string, name: string) => new RegExp(`name="${name}" value="([^"]*)"`).exec(html)![1].replace(/&#(\d+);/g, (_, n) => String.fromCharCode(n));

test("the owner connects Claude through GitHub, uses the tools, and stays signed in", async () => {
	const w = await world();
	const s = await serve(w);
	const no = await call(s.url);
	assert.equal(no.status, 401);
	assert.match(no.headers.get("www-authenticate")!, /resource_metadata="[^"]+\/\.well-known\/oauth-protected-resource\/mcp"/);

	const me = claude(s.url);
	const go = browser(s.url);
	const ask = await toConsent(s.url, go, await me.start());
	assert.match(ask, /\/consent\?/);
	const html = await (await go(ask)).text();
	assert.match(html, /signed in as <strong>Camo651/);
	const query = field(html, "query");

	// Another site can't press Connect for you.
	assert.equal((await go("/consent", { query, answer: "yes" }, "https://evil.example")).status, 400);
	const back = new URL(at(await go("/consent", { query, answer: "yes" })));
	assert.equal(back.origin + back.pathname, BACK);
	assert.equal(back.searchParams.get("state"), "s1");
	await me.finish(back.searchParams.get("code")!);
	const first = me.tokens!;
	assert.ok(first.access_token && first.refresh_token);
	assert.deepEqual(new Set(s.fetched), new Set([CLAUDE]));

	// Nothing in the file can be used to sign in, here or at GitHub.
	const raw = readdirSync(path.join(w.dir, "data")).filter((f) => f.startsWith("auth-")).map((f) => readFileSync(path.join(w.dir, "data", f), "latin1")).join("");
	assert.ok(raw.includes("github.invalid"));
	for (const t of [first.refresh_token!, first.access_token, "gho_secret_value"]) assert.ok(!raw.includes(t));

	// A new deploy keeps the sign-in.
	await s.close();
	const s2 = await serve(w, { port: s.port });
	const mcp = new Client({ name: "test", version: "1" });
	await mcp.connect(new StreamableHTTPClientTransport(new URL(`${s2.url}/mcp`), { authProvider: me.provider }));
	const { tools } = await mcp.listTools();
	assert.deepEqual(tools.filter((t) => t.annotations?.readOnlyHint).map((t) => t.name), ["list_tasks", "find_notes", "read_note"]);
	const said = (await mcp.callTool({ name: "list_tasks", arguments: {} })) as { content: { text: string }[] };
	assert.match(said.content[0].text, /1 tasks for today[\s\S]*Pick up plywood/);
	await mcp.callTool({ name: "change_tasks", arguments: { update: [{ task: "t-ply", field: "status", value: "done" }] } });
	assert.match(w.onHub("Tasks/Pick up plywood.md"), /status: done/);

	// Claude stays connected after the browser's own sign-in has ended.
	new DatabaseSync(path.join(w.dir, "data", readdirSync(path.join(w.dir, "data")).find((f) => /^auth-\w+\.db$/.test(f))!)).exec('delete from "session"');
	assert.equal(await auth(me.provider, { serverUrl: `${s2.url}/mcp` }), "AUTHORIZED");
	assert.notEqual(me.tokens!.refresh_token, first.refresh_token);
	assert.equal((await call(s2.url, me.tokens!.access_token)).status, 200);
	assert.equal((await call(s2.url, me.tokens!.refresh_token)).status, 401);
	// A code used twice was stolen by someone, so it ends that connection.
	const latest = me.tokens!;
	await assert.rejects(me.finish(back.searchParams.get("code")!));
	me.tokens = latest;
	await assert.rejects(auth({ ...me.provider, redirectToAuthorization: () => assert.fail("asked to sign in again") }, { serverUrl: `${s2.url}/mcp` }));
	me.tokens = latest;
	await s2.close();

	// Allowing a different account shuts out passes already given.
	const s3 = await serve(w, { port: s.port, ownerId: "999" });
	assert.equal((await call(s3.url, me.tokens!.access_token)).status, 403);
	await s3.close();
});

test("any other GitHub account is turned away, even with the same name", async () => {
	const w = await world();
	const s = await serve(w);
	github.id = 42;
	try {
		const go = browser(s.url);
		const to = await toConsent(s.url, go, await claude(s.url).start());
		assert.match(to, /\/denied\?.*error=not_allowed/);
		const page = await go(to);
		assert.equal(page.status, 403);
		assert.match(await page.text(), /isn’t allowed/);
		const db = new DatabaseSync(path.join(w.dir, "data", readdirSync(path.join(w.dir, "data")).find((f) => /^auth-\w+\.db$/.test(f))!));
		assert.equal((db.prepare('select count(*) n from "user"').get() as { n: number }).n, 0);
		assert.equal((db.prepare('select count(*) n from "session"').get() as { n: number }).n, 0);
	} finally {
		github.id = OWNER;
		await s.close();
	}
});

test("only Claude can connect, only to claude.ai, and there's no other way in", async () => {
	const w = await world();
	const s = await serve(w);
	const go = browser(s.url);
	const start = new URL(await claude(s.url).start());
	const tryWith = async (k: string, v: string) => {
		const u = new URL(start);
		u.searchParams.set(k, v);
		const res = await go(u.href);
		return `${res.status} ${res.headers.get("location") ?? ""}`;
	};
	for (const bad of [await tryWith("client_id", "https://evil.example/client"), await tryWith("client_id", "https://claude.ai/oauth/claude-code-client-metadata"), await tryWith("redirect_uri", "https://evil.example/cb")]) assert.ok(!/\/login\?|^30\d https:\/\/evil/.test(bad), bad);
	assert.match(await tryWith("state", "fine"), /^302 \/login\?/);
	assert.ok(!s.fetched.some((u) => u.includes("evil")));
	const post = (p: string, body: object) => fetch(s.url + p, { method: "POST", headers: { "Content-Type": "application/json", origin: s.url }, body: JSON.stringify(body) });
	assert.ok((await post("/auth/oauth2/register", { redirect_uris: [BACK], token_endpoint_auth_method: "none" })).status >= 400);
	assert.ok((await post("/auth/sign-up/email", { email: "a@b.co", password: "long-enough-1", name: "x" })).status >= 400);
	const about = (await (await fetch(`${s.url}/.well-known/oauth-authorization-server/auth`)).json()) as Record<string, unknown>;
	assert.equal(about.client_id_metadata_document_supported, true);
	assert.ok((about.token_endpoint_auth_methods_supported as string[]).includes("none"));
	assert.deepEqual(about.code_challenge_methods_supported, ["S256"]);
	assert.equal(about.registration_endpoint, undefined);
	await s.close();
});

test("it asks every time, and changing the secret means signing in again", async () => {
	const w = await world();
	const connect = async (url: string) => {
		const me = claude(url);
		const go = browser(url);
		const query = field(await (await go(await toConsent(url, go, await me.start()))).text(), "query");
		await me.finish(new URL(at(await go("/consent", { query, answer: "yes" }))).searchParams.get("code")!);
		return me.tokens!;
	};
	const s = await serve(w);
	await connect(s.url);
	const old = await connect(s.url);
	await s.close();
	const s2 = await serve(w, { port: s.port, secret: `${SECRET.slice(1)}Z` });
	const now = await connect(s2.url);
	assert.equal((await call(s2.url, now.access_token)).status, 200);
	assert.equal((await call(s2.url, old.access_token)).status, 401);
	await s2.close();
});
