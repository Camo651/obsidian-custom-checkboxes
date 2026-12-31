#!/usr/bin/env node
// Sets up and deploys the Cambot server through NSM's project API, then checks it.
// Asks for what it needs. Secrets are typed hidden, sent only to NSM, and never saved or printed.
// Run it again any time: press Enter to keep a secret that's already set.
import { randomBytes } from "node:crypto";
import { createInterface } from "node:readline";
import { Writable } from "node:stream";

const REPO = "camo651/obsidian-custom-checkboxes";
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

let hidden = false;
const out = new Writable({ write: (chunk, _e, done) => (hidden || process.stdout.write(chunk), done()) });
const rl = createInterface({ input: process.stdin, output: out, terminal: process.stdin.isTTY });
const typed = [];
const waiting = [];
rl.on("line", (l) => (waiting.length ? waiting.shift()(l) : typed.push(l)));
const ask = async (question, { secret = false, fallback = "" } = {}) => {
	process.stdout.write(fallback ? `${question} [${fallback}] ` : `${question} `);
	hidden = secret;
	const line = typed.length ? typed.shift() : await new Promise((r) => waiting.push(r));
	hidden = false;
	if (secret) process.stdout.write("\n");
	return line.trim() || fallback;
};
const stop = (why) => {
	console.error(`\n${why}`);
	process.exit(1);
};

const nsm = new URL(await ask("NSM address:", { fallback: "https://nsm.mosaiq.dev" })).origin;
if (!nsm.startsWith("https://") && !/^http:\/\/(localhost|127\.0\.0\.1)(:|$)/.test(nsm)) stop("NSM has to be on https, or the key would travel in the open.");
const key = await ask("NSM API key (hidden):", { secret: true });
if (!key.startsWith("nsm_")) stop("That doesn't look like an NSM key. They start with nsm_.");

async function call(method, path, body) {
	let res;
	try {
		res = await fetch(`${nsm}/api/v1${path}`, { method, headers: { authorization: `Bearer ${key}`, "content-type": "application/json" }, body: body && JSON.stringify(body), signal: AbortSignal.timeout(120_000) });
	} catch (e) {
		throw new Error(`Couldn't reach NSM: ${e.cause?.message ?? e.message}`);
	}
	const text = await res.text();
	let json = null;
	try {
		json = JSON.parse(text);
	} catch {
		// Older versions of NSM answer in plain text here.
	}
	if (!res.ok || json === null) throw new Error(json?.error ?? `NSM answered ${res.status}. If it hasn't updated to the version with the project API yet, wait for that first.`);
	return json;
}

try {
	let project = await call("GET", "/project");
	if (project.repo.toLowerCase() !== REPO) stop(`That key is for ${project.repo}, not ${REPO}.`);
	console.log(`\nProject ${project.id}. Reading the repo...`);
	project = await call("POST", "/project/sync");
	if (!project.hasDockerCompose) stop("NSM can't see the compose file. Is the project on the main branch?");

	if (!project.node) {
		const nodeId = project.nodes.length === 1 ? project.nodes[0] : await ask(`Which machine? ${project.nodes.join(", ")}:`);
		project = await call("PUT", "/project/node", { nodeId });
	}
	console.log(`Machine: ${project.node}`);

	const domain = (await ask("Domain for Cambot:", { fallback: project.domains[0]?.domain ?? "" })).toLowerCase();
	const isSet = (name) => project.env.find((e) => e.name === name)?.set;
	const values = {};
	const old = project.env.find((e) => e.name === "ALLOWED_GITHUB_ID")?.set;
	const account = await ask(old ? "GitHub account allowed in, Enter to keep:" : "GitHub account allowed in:", { fallback: old ? "" : "Camo651" });
	if (account) {
		// The number stays with the account for good. The name doesn't.
		const res = await fetch(`https://api.github.com/users/${encodeURIComponent(account)}`, { signal: AbortSignal.timeout(20_000) }).catch(() => null);
		const user = res?.ok ? await res.json() : null;
		if (!user?.id || user.type !== "User") stop(res?.status === 404 ? `There's no GitHub account called ${account}.` : "Couldn't look that account up on GitHub. Try again in a few minutes.");
		console.log(`Only ${user.login} (GitHub account ${user.id}) will be let in.`);
		values.ALLOWED_GITHUB_ID = String(user.id);
	}
	if (!isSet("AUTH_SECRET")) values.AUTH_SECRET = randomBytes(32).toString("hex");
	if (!isSet("GITHUB_CLIENT_ID")) console.log(`\nMake a GitHub OAuth app at https://github.com/settings/applications/new\n  Homepage: https://${domain}\n  Callback: https://${domain}/auth/callback/github\nThen press "Generate a new client secret" on its page.\n`);
	for (const [name, question] of [
		["VAULT_GITHUB_TOKEN", "GitHub token for the vault (hidden):"],
		["GITHUB_CLIENT_ID", "OAuth app client ID:"],
		["GITHUB_CLIENT_SECRET", "OAuth app client secret (hidden):"],
	]) {
		const value = await ask(isSet(name) ? `${question.slice(0, -1)}, Enter to keep:` : question, { secret: name !== "GITHUB_CLIENT_ID" });
		if (!value && !isSet(name)) stop(`${name} is needed.`);
		if (value) values[name] = value;
	}

	await call("PUT", `/project/domains/${encodeURIComponent(domain)}`, { routes: [{ path: "/", type: "proxy", readinessPath: "/healthz" }] });
	Object.assign(values, {
		API_PORT: { from: "port", domain, path: "/" },
		PUBLIC_URL: { from: "url", domain, path: "/" },
		VOLUME_PATH: { from: "volume" },
	});
	for (const [name, value] of Object.entries({ VAULT_REPO: "Camo651/obsidian", VAULT_BRANCH: "main", TZ: "America/New_York", NODE_ENV: "production" })) {
		if (project.env.some((e) => e.name === name) && !isSet(name)) values[name] = value;
	}
	await call("PUT", "/project/env", { values });
	const missing = (await call("GET", "/project")).missingEnv;
	if (missing.length) console.log(`Still empty, which may be fine: ${missing.join(", ")}`);

	const { deployId } = await call("POST", "/deploys");
	console.log("\nDeploying. The log follows.\n");
	let after = 0;
	let deploy;
	const until = Date.now() + 30 * 60_000;
	do {
		await wait(3000);
		deploy = await call("GET", `/deploys/${deployId}?after=${after}`);
		process.stdout.write(deploy.log);
		after = deploy.next;
	} while (!deploy.finished && Date.now() < until);
	if (!["deployed", "healthy"].includes(deploy.state)) stop(`The deploy ended as "${deploy.state}". Copy the log above into the chat. Secret values are hidden in it.`);

	// The certificate for a new domain can take a few minutes.
	process.stdout.write(`\nDeployed. Waiting for https://${domain} `);
	const site = nsm.startsWith("https://") ? `https://${domain}` : null;
	let last = "no answer yet";
	for (let i = 0; site && i < 60; i++) {
		try {
			const health = await fetch(`${site}/healthz`, { signal: AbortSignal.timeout(10_000) });
			const locked = await fetch(`${site}/mcp`, { method: "POST", signal: AbortSignal.timeout(10_000) });
			if (health.ok && (await health.json()).ok && locked.status === 401) {
				console.log(`\n\nCambot is up, and locked until you sign in with GitHub.\nIn Claude, add a custom connector with this address:\n\n  ${site}/mcp`);
				process.exit(0);
			}
			last = `it answered ${health.status}`;
		} catch (e) {
			last = e.cause?.code ?? e.message;
		}
		process.stdout.write(".");
		await wait(10_000);
	}
	if (site) stop(`The deploy worked, but ${site} isn't answering (${last}). Check that the domain's DNS record points at the NSM leader.`);
	console.log("skipped, because this NSM is local.");
	process.exit(0);
} catch (e) {
	stop(e.message);
}
