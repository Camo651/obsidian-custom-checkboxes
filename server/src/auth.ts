// Sign-in for one person. Claude registers itself, sends them here to type the password, and gets its own tokens.
import { createHash, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import type { Response } from "express";
import type { OAuthRegisteredClientsStore } from "@modelcontextprotocol/sdk/server/auth/clients.js";
import { InvalidClientMetadataError, InvalidGrantError, InvalidTargetError, InvalidTokenError } from "@modelcontextprotocol/sdk/server/auth/errors.js";
import type { AuthorizationParams, OAuthServerProvider } from "@modelcontextprotocol/sdk/server/auth/provider.js";
import type { AuthInfo } from "@modelcontextprotocol/sdk/server/auth/types.js";
import type { OAuthClientInformationFull, OAuthTokens } from "@modelcontextprotocol/sdk/shared/auth.js";
import type { Store } from "./store";

/** Only the Claude apps can connect. */
const CALLBACKS = ["https://claude.ai/api/mcp/auth_callback", "https://claude.com/api/mcp/auth_callback"];
const MINUTE = 60_000;
const ACCESS = 60 * MINUTE;
const REFRESH = 90 * 24 * 60 * MINUTE;
/** A replaced refresh token works a little longer, in case the reply that replaced it was lost. */
const GRACE = MINUTE;
const TRIES = 8;

interface Token {
	kind: "access" | "refresh";
	client: string;
	until: number;
}
interface Waiting {
	client: string;
	params: AuthorizationParams;
	until: number;
}

const hash = (s: string) => createHash("sha256").update(s).digest("hex");
const same = (a: string, b: string) => timingSafeEqual(Buffer.from(hash(a)), Buffer.from(hash(b)));

export class Auth implements OAuthServerProvider {
	private waiting = new Map<string, Waiting>();
	private codes = new Map<string, Waiting>();
	private wrong: number[] = [];

	constructor(
		private store: Store,
		private password: string,
		private resource: URL,
	) {}

	clientsStore: OAuthRegisteredClientsStore = {
		getClient: (id) => (this.store.get<Record<string, OAuthClientInformationFull>>("clients") ?? {})[id],
		registerClient: (client) => {
			if (!client.redirect_uris.length || !client.redirect_uris.every((u) => CALLBACKS.includes(String(u)))) throw new InvalidClientMetadataError("Only Claude can connect here");
			const full = { ...client, client_id: (client as OAuthClientInformationFull).client_id ?? randomUUID() } as OAuthClientInformationFull;
			// Claude registers again on each new connection. Keep those in use and the newest few.
			const used = new Set(Object.values(this.tokens()).map((t) => t.client));
			const all = Object.entries(this.store.get<Record<string, OAuthClientInformationFull>>("clients") ?? {});
			const kept = all.filter(([id], i) => used.has(id) || i >= all.length - 20);
			this.store.set("clients", Object.fromEntries([...kept, [full.client_id, full]]));
			return full;
		},
	};

	private tokens(): Record<string, Token> {
		const now = Date.now();
		return Object.fromEntries(Object.entries(this.store.get<Record<string, Token>>("tokens") ?? {}).filter(([, t]) => t.until > now));
	}

	async authorize(client: OAuthClientInformationFull, params: AuthorizationParams, res: Response): Promise<void> {
		this.right(params.resource);
		const now = Date.now();
		for (const map of [this.waiting, this.codes]) for (const [k, w] of map) if (w.until < now) map.delete(k);
		if (this.waiting.size > 200) this.waiting.clear();
		const id = randomBytes(24).toString("base64url");
		this.waiting.set(id, { client: client.client_id, params, until: now + 10 * MINUTE });
		this.page(res, id, params.redirectUri);
	}

	private page(res: Response, id: string, redirect: string, problem = "", status = 200): void {
		res.status(status)
			.set({ "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", "X-Frame-Options": "DENY", "Referrer-Policy": "no-referrer", "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; form-action 'self' https://claude.ai https://claude.com" })
			.send(`<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Connect Cambot</title>
<style>:root{color-scheme:light dark}body{font:17px/1.5 system-ui;margin:0;min-height:100vh;display:grid;place-items:center}form{width:min(22rem,88vw);display:grid;gap:.9rem}h1{font-size:1.5rem;margin:0}p{margin:0}input,button{font:inherit;padding:.7rem .8rem;border-radius:.5rem;border:1px solid GrayText}button{background:#17635f;color:#fff;border:0;font-weight:600}.no{color:#c0392b}</style>
<form method="post" action="/signin"><h1>Connect Cambot</h1><p>This lets Claude read your notes and change your tasks. You’ll go back to ${new URL(redirect).hostname}.</p>
${problem ? `<p class="no" role="alert">${problem}</p>` : ""}<input type="hidden" name="id" value="${id}"><label for="p">Password</label><input id="p" name="password" type="password" autocomplete="current-password" autofocus required><button>Connect</button></form></html>`);
	}

	/** The password form. */
	signIn(body: { id?: unknown; password?: unknown }, res: Response): void {
		const id = String(body?.id ?? "");
		const w = this.waiting.get(id);
		const now = Date.now();
		if (!w || w.until < now) return void res.status(400).type("text").send("This page is too old. Go back to Claude and connect again.");
		this.wrong = this.wrong.filter((t) => now - t < 15 * MINUTE);
		if (this.wrong.length >= TRIES) return this.page(res, id, w.params.redirectUri, "Too many tries. Wait 15 minutes.", 429);
		if (!same(String(body.password ?? ""), this.password)) {
			this.wrong.push(now);
			return this.page(res, id, w.params.redirectUri, "That’s not the password.", 401);
		}
		this.waiting.delete(id);
		const code = randomBytes(32).toString("base64url");
		this.codes.set(hash(code), { ...w, until: now + 5 * MINUTE });
		const to = new URL(w.params.redirectUri);
		to.searchParams.set("code", code);
		if (w.params.state !== undefined) to.searchParams.set("state", w.params.state);
		res.redirect(302, to.href);
	}

	private right(resource?: URL): void {
		if (resource && resource.href.replace(/\/$/, "") !== this.resource.href.replace(/\/$/, "")) throw new InvalidTargetError("That isn't this server");
	}

	async challengeForAuthorizationCode(client: OAuthClientInformationFull, code: string): Promise<string> {
		const c = this.codes.get(hash(code));
		if (!c || c.client !== client.client_id || c.until < Date.now()) throw new InvalidGrantError("That code isn't valid");
		return c.params.codeChallenge;
	}

	async exchangeAuthorizationCode(client: OAuthClientInformationFull, code: string, _verifier?: string, redirect?: string, resource?: URL): Promise<OAuthTokens> {
		await this.challengeForAuthorizationCode(client, code);
		const c = this.codes.get(hash(code))!;
		this.codes.delete(hash(code));
		if (redirect !== undefined && redirect !== c.params.redirectUri) throw new InvalidGrantError("The address doesn't match");
		this.right(resource);
		return this.issue(client.client_id, this.tokens());
	}

	async exchangeRefreshToken(client: OAuthClientInformationFull, refresh: string, _scopes?: string[], resource?: URL): Promise<OAuthTokens> {
		this.right(resource);
		const all = this.tokens();
		const old = all[hash(refresh)];
		if (old?.kind !== "refresh" || old.client !== client.client_id) throw new InvalidGrantError("Sign in again");
		old.until = Math.min(old.until, Date.now() + GRACE);
		return this.issue(client.client_id, all);
	}

	private issue(client: string, all: Record<string, Token>): OAuthTokens {
		const access = randomBytes(32).toString("base64url");
		const refresh = randomBytes(32).toString("base64url");
		const now = Date.now();
		// Only fingerprints are kept, so the file can't be used to sign in.
		this.store.set("tokens", { ...all, [hash(access)]: { kind: "access", client, until: now + ACCESS }, [hash(refresh)]: { kind: "refresh", client, until: now + REFRESH } });
		return { access_token: access, refresh_token: refresh, token_type: "bearer", expires_in: ACCESS / 1000 };
	}

	async verifyAccessToken(token: string): Promise<AuthInfo> {
		const t = this.tokens()[hash(token)];
		if (t?.kind !== "access") throw new InvalidTokenError("Sign in again");
		return { token, clientId: t.client, scopes: [], expiresAt: Math.floor(t.until / 1000), resource: this.resource };
	}
}
