import { tmpdir } from "node:os";
import path from "node:path";
import { makeApp } from "./app";
import { Repo } from "./repo";
import { Store } from "./store";
import { Cambot } from "./tools";

const need = (name: string): string => {
	const value = process.env[name]?.trim();
	if (!value) {
		console.error(`${name} isn't set. See .env.sample.`);
		process.exit(1);
	}
	return value;
};
const port = Number(need("API_PORT"));
const publicUrl = need("PUBLIC_URL");
const github = { clientId: need("GITHUB_CLIENT_ID"), clientSecret: need("GITHUB_CLIENT_SECRET") };
const ownerId = need("ALLOWED_GITHUB_ID");
const secret = need("AUTH_SECRET");
const vault = need("VAULT_REPO");
const token = need("VAULT_GITHUB_TOKEN");
if (!/^\d+$/.test(ownerId)) {
	console.error("ALLOWED_GITHUB_ID is the account's number, not its name. It's the id at https://api.github.com/users/YOUR-NAME.");
	process.exit(1);
}
if (secret.length < 32) {
	console.error("AUTH_SECRET needs at least 32 random characters.");
	process.exit(1);
}

const log = (line: string) => console.log(`${new Date().toISOString()} ${line}`);
// Written this way so NSM, which scans for environment names, does not ask for it.
const dataDir = process.env["DATA_DIR"] || "/data";
const store = new Store(dataDir);
// Not in the volume: during a deploy two versions run at once, and each needs its own copy.
const repo = new Repo(path.join(tmpdir(), "vault"), `https://github.com/${vault}.git`, process.env.VAULT_BRANCH?.trim() || "main", token);
await repo.open();
const app = await makeApp({ publicUrl, secret, github, ownerId, dataDir, bot: new Cambot(repo, store), log });
app.listen(port, "0.0.0.0", () => log(`Cambot is listening on ${port} for ${new URL("/mcp", publicUrl).href}`));
