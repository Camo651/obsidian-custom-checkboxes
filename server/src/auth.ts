// Sign-in, all of it done by Better Auth: GitHub proves who you are, and Better Auth gives Claude its own passes.
// Our part is the settings: one GitHub account may come in, and one app, Claude, may connect.
import { createHash } from "node:crypto";
import { mkdirSync } from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { cimd } from "@better-auth/cimd";
import { fetchClientMetadataResource } from "@better-auth/cimd/node";
import { mcp, requireMcpAuth } from "@better-auth/mcp";
import { betterAuth, type BetterAuthOptions } from "better-auth";
import { getMigrations } from "better-auth/db/migration";
import { jwt } from "better-auth/plugins";

/** How the Claude apps name themselves. It's a page on claude.ai that only allows sending people back to claude.ai. */
export const CLAUDE = "https://claude.ai/oauth/mcp-oauth-client-metadata";
const DAY = 24 * 60 * 60;

export interface AuthSettings {
	publicUrl: string;
	secret: string;
	github: { clientId: string; clientSecret: string };
	/** The number GitHub gives an account for good. A name can be changed, then taken by someone else. */
	ownerId: string;
	dataDir: string;
	/** Tests hand over Claude's page without the internet. */
	fetchClient?: typeof fetchClientMetadataResource;
}

export async function makeAuth(o: AuthSettings) {
	const base = new URL(o.publicUrl).origin;
	const resource = `${base}/mcp`;
	mkdirSync(o.dataDir, { recursive: true });
	// The secret locks what's in the file, so a new secret starts a new one.
	const name = createHash("sha256").update(o.secret).digest("hex").slice(0, 8);
	const database = new DatabaseSync(path.join(o.dataDir, `auth-${name}.db`));
	// Two versions share this file for a moment during a deploy.
	database.exec("PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000;");
	const options = {
		baseURL: base,
		basePath: "/auth",
		secret: o.secret,
		database,
		telemetry: { enabled: false },
		socialProviders: {
			github: {
				...o.github,
				// It only needs to know which account this is, so it asks GitHub for no permissions.
				disableDefaultScope: true,
				mapProfileToUser: (p) => ({ name: p.login, email: `${p.id}@github.invalid`, emailVerified: false }),
			},
		},
		user: {
			validateUserInfo: ({ source }) => {
				if (source.oauth?.providerId === "github" && String(source.oauth.profile?.id) === o.ownerId) return;
				return { error: "not_allowed" };
			},
		},
		account: { accountLinking: { enabled: false }, encryptOAuthTokens: true },
		session: { expiresIn: DAY },
		rateLimit: { enabled: true },
		// NSM's nginx sets this one itself, so it can't be faked.
		advanced: { ipAddress: { ipAddressHeaders: ["x-real-ip"] } },
		onAPIError: { errorURL: `${base}/denied` },
		disabledPaths: ["/token"],
		plugins: [
			jwt({ disableSettingJwtHeader: true }),
			mcp({ loginPage: "/login", consentPage: "/consent", resource, scopes: ["offline_access"], refreshTokenExpiresIn: 90 * DAY }),
			cimd({ fetchClientMetadataResource: o.fetchClient ?? fetchClientMetadataResource, metadataProfile: "mcp-2026-07-28", metadataStaleIfError: DAY, isMetadataDocumentUrlAllowed: (url) => url === CLAUDE }),
		],
	} satisfies BetterAuthOptions;
	await (await getMigrations(options)).runMigrations();
	const auth = betterAuth(options);

	/** Checked on every call, so changing the allowed account shuts the old one out straight away. */
	const isOwner = async (userId: unknown): Promise<boolean> => {
		if (typeof userId !== "string") return false;
		const accounts = await (await auth.$context).internalAdapter.findAccounts(userId);
		return accounts.some((a) => a.providerId === "github" && a.accountId === o.ownerId);
	};
	const guard = (handler: (req: Request) => Promise<Response>) =>
		requireMcpAuth(auth, async (req, claims) => ((await isOwner(claims.sub)) ? handler(req) : new Response("Not allowed", { status: 403 })), { resource });
	return { auth, base, guard };
}
