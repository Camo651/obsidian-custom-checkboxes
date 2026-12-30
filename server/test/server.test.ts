import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { today } from "../../src/cambot/vault";
import { makeApp } from "../src/app";
import { editFrontmatter } from "../src/obsidian";
import { Repo } from "../src/repo";
import { Store } from "../src/store";
import { Cambot } from "../src/tools";

const PASSWORD = "correct-horse-battery";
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

test("Claude can sign in, use the tools and stay signed in, and nobody else can", async () => {
	const w = await world();
	const start = (port = 0) => new Promise<{ url: string; close: () => void }>((ok) => {
		const s = makeApp({ publicUrl: "https://cambot.example.com", password: PASSWORD, store: w.store, bot: w.bot, log: () => {} }).listen(port, "127.0.0.1", () => ok({ url: `http://127.0.0.1:${(s.address() as AddressInfo).port}`, close: () => s.close() }));
	});
	const { url } = await start();
	const form = (p: string, body: Record<string, string>) => fetch(url + p, { method: "POST", redirect: "manual", body: new URLSearchParams(body) });

	const no = await fetch(`${url}/mcp`, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
	assert.equal(no.status, 401);
	assert.match(no.headers.get("www-authenticate")!, /resource_metadata="https:\/\/cambot\.example\.com\/\.well-known\/oauth-protected-resource\/mcp"/);
	const about = await (await fetch(`${url}/.well-known/oauth-protected-resource/mcp`)).json();
	assert.equal(about.resource, "https://cambot.example.com/mcp");
	const server = await (await fetch(`${url}/.well-known/oauth-authorization-server`)).json();
	assert.deepEqual(server.code_challenge_methods_supported, ["S256"]);
	assert.ok(server.registration_endpoint);

	const register = (uri: string) => fetch(`${url}/register`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ client_name: "Claude", redirect_uris: [uri], token_endpoint_auth_method: "none", grant_types: ["authorization_code", "refresh_token"], response_types: ["code"] }) });
	assert.equal((await register("https://evil.example/cb")).status, 400);
	const client = await (await register(BACK)).json();

	const verifier = "v".repeat(64);
	const q = new URLSearchParams({ client_id: client.client_id, redirect_uri: BACK, response_type: "code", code_challenge: createHash("sha256").update(verifier).digest("base64url"), code_challenge_method: "S256", state: "s1", resource: "https://cambot.example.com/mcp" });
	const page = await (await fetch(`${url}/authorize?${q}`)).text();
	const id = /name="id" value="([^"]+)"/.exec(page)![1];
	assert.equal((await form("/signin", { id, password: "guess" })).status, 401);
	const back = new URL((await form("/signin", { id, password: PASSWORD })).headers.get("location")!);
	assert.equal(back.origin + back.pathname, BACK);
	assert.equal(back.searchParams.get("state"), "s1");
	const code = back.searchParams.get("code")!;
	const swap = (v: string) => form("/token", { grant_type: "authorization_code", client_id: client.client_id, code, code_verifier: v, redirect_uri: BACK, resource: "https://cambot.example.com/mcp" });
	assert.equal((await swap("w".repeat(64))).status, 400);
	const got = await (await swap(verifier)).json();
	assert.ok(got.access_token && got.refresh_token);
	assert.equal((await swap(verifier)).status, 400);
	assert.ok(!readFileSync(path.join(w.dir, "data/tokens.json"), "utf8").includes(got.refresh_token));

	// A new deploy keeps the sign-in.
	const again = await start();
	const mcp = new Client({ name: "test", version: "1" });
	await mcp.connect(new StreamableHTTPClientTransport(new URL(`${again.url}/mcp`), { requestInit: { headers: { Authorization: `Bearer ${got.access_token}` } } }));
	const { tools } = await mcp.listTools();
	assert.deepEqual(tools.filter((t) => t.annotations?.readOnlyHint).map((t) => t.name), ["list_tasks", "find_notes", "read_note"]);
	const said = (await mcp.callTool({ name: "list_tasks", arguments: {} })) as { content: { text: string }[] };
	assert.match(said.content[0].text, /1 tasks for today[\s\S]*Pick up plywood/);
	await mcp.callTool({ name: "change_tasks", arguments: { update: [{ task: "t-ply", field: "status", value: "done" }] } });
	assert.match(w.onHub("Tasks/Pick up plywood.md"), /status: done/);

	const refreshed = await form("/token", { grant_type: "refresh_token", client_id: client.client_id, refresh_token: got.refresh_token });
	assert.equal(refreshed.status, 200);
	const bad = await form("/token", { grant_type: "refresh_token", client_id: client.client_id, refresh_token: got.access_token });
	assert.equal((await bad.json()).error, "invalid_grant");
});

test("guessing the password gets shut out", async () => {
	const w = await world();
	const app = makeApp({ publicUrl: "https://c.example.com", password: PASSWORD, store: w.store, bot: w.bot, log: () => {} });
	const s = app.listen(0, "127.0.0.1");
	await new Promise((r) => s.once("listening", r));
	const url = `http://127.0.0.1:${(s.address() as AddressInfo).port}`;
	const c = await (await fetch(`${url}/register`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ redirect_uris: [BACK], token_endpoint_auth_method: "none" }) })).json();
	const page = await (await fetch(`${url}/authorize?${new URLSearchParams({ client_id: c.client_id, redirect_uri: BACK, response_type: "code", code_challenge: "x".repeat(43), code_challenge_method: "S256" })}`)).text();
	const id = /name="id" value="([^"]+)"/.exec(page)![1];
	const go = async (password: string) => (await fetch(`${url}/signin`, { method: "POST", redirect: "manual", body: new URLSearchParams({ id, password }) })).status;
	for (let i = 0; i < 8; i++) assert.equal(await go(`no${i}`), 401);
	assert.equal(await go(PASSWORD), 429);
});
