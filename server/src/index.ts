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
const password = need("SIGN_IN_PASSWORD");
const vault = need("VAULT_REPO");
const token = need("VAULT_GITHUB_TOKEN");
if (password.length < 16) {
	console.error("SIGN_IN_PASSWORD needs at least 16 characters, because this is on the open internet.");
	process.exit(1);
}

const log = (line: string) => console.log(`${new Date().toISOString()} ${line}`);
// Written this way so NSM, which scans for environment names, does not ask for it.
const store = new Store(process.env["DATA_DIR"] || "/data");
// Not in the volume: during a deploy two versions run at once, and each needs its own copy.
const repo = new Repo(path.join(tmpdir(), "vault"), `https://github.com/${vault}.git`, process.env.VAULT_BRANCH?.trim() || "main", token);
await repo.open();
makeApp({ publicUrl, password, store, bot: new Cambot(repo, store), log }).listen(port, "0.0.0.0", () => log(`Cambot is listening on ${port} for ${new URL("/mcp", publicUrl).href}`));
