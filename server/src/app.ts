import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { toNodeHandler } from "better-auth/node";
import express, { type Express } from "express";
import { type AuthSettings, makeAuth } from "./auth";
import { consentPage, deniedPage } from "./pages";
import { type Cambot, makeServer } from "./tools";

const BODY_LIMIT = 1024 * 1024;

export async function makeApp(o: AuthSettings & { bot: Cambot; log: (line: string) => void }): Promise<Express> {
	const { auth, base, guard } = await makeAuth(o);
	const go = (url: string, from?: Response) => {
		const headers = new Headers({ Location: url, "Cache-Control": "no-store" });
		for (const c of from?.headers.getSetCookie() ?? []) headers.append("Set-Cookie", c);
		return new Response(null, { status: 302, headers });
	};
	/** Ask Better Auth as this browser, so its own checks on cookies and origin all apply. */
	const send = (req: Request, path: string, body: object) => {
		const headers = new Headers({ "Content-Type": "application/json", Accept: "application/json", Origin: req.headers.get("origin") ?? "" });
		for (const name of ["cookie", "x-real-ip", "user-agent"]) if (req.headers.has(name)) headers.set(name, req.headers.get(name)!);
		return auth.handler(new Request(`${base}/auth${path}`, { method: "POST", headers, body: JSON.stringify(body) }));
	};
	const queryOf = (req: Request) => new URL(req.url).search.slice(1);

	const login = async (req: Request) => {
		// A plain link, so there's no origin to pass on. This only starts a sign-in, and GitHub does the rest.
		const headers = new Headers(req.headers);
		headers.set("origin", base);
		const from = new Request(req.url, { headers });
		const res = await send(from, "/sign-in/social", { provider: "github", callbackURL: "/", errorCallbackURL: "/denied", oauth_query: queryOf(req) });
		const { url } = res.ok ? ((await res.json()) as { url?: string }) : {};
		return url ? go(url, res) : deniedPage(false);
	};
	const consent = async (req: Request) => {
		const session = await auth.api.getSession({ headers: req.headers });
		return session ? consentPage(queryOf(req), session.user.name) : go(`/login?${queryOf(req)}`);
	};
	const answer = async (req: Request) => {
		const form = new URLSearchParams(await req.text());
		const res = await send(req, "/oauth2/consent", { accept: form.get("answer") === "yes", oauth_query: form.get("query") ?? "" });
		const { url } = res.ok ? ((await res.json()) as { url?: string }) : {};
		return url ? go(url, res) : deniedPage(false);
	};
	const mcp = guard(async (req) => {
		if (req.method !== "POST") return Response.json({ jsonrpc: "2.0", error: { code: -32000, message: "Method not allowed." }, id: null }, { status: 405, headers: { Allow: "POST" } });
		// Each request stands alone, so a deploy never breaks a conversation.
		const server = makeServer(o.bot, o.log);
		const transport = new WebStandardStreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
		await server.connect(transport);
		try {
			return await transport.handleRequest(req);
		} finally {
			await server.close();
		}
	});

	const app = express();
	app.disable("x-powered-by");
	app.use((req, res, next) => {
		if (Number(req.headers["content-length"] ?? 0) > BODY_LIMIT) return void res.status(413).end();
		next();
	});
	app.get("/healthz", (_req, res) => void res.json({ ok: true }));
	app.get("/login", toNodeHandler(login));
	app.get("/consent", toNodeHandler(consent));
	app.post("/consent", toNodeHandler(answer));
	app.get("/denied", toNodeHandler(async (req) => deniedPage(new URL(req.url).searchParams.get("error") === "not_allowed")));
	app.all("/mcp", toNodeHandler(mcp));
	// Always show the page that asks, even for an app you've said yes to before. A link alone should never connect anything.
	const authorize = (req: Request) => {
		const url = new URL(req.url);
		url.searchParams.set("prompt", "consent");
		return auth.handler(new Request(url, { headers: req.headers }));
	};
	app.get("/auth/oauth2/authorize", toNodeHandler(authorize));
	app.all(["/auth/*path", "/.well-known/*path"], toNodeHandler(auth.handler));
	return app;
}
