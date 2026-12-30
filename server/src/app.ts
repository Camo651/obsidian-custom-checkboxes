import express, { type Express } from "express";
import { requireBearerAuth } from "@modelcontextprotocol/sdk/server/auth/middleware/bearerAuth.js";
import { getOAuthProtectedResourceMetadataUrl, mcpAuthRouter } from "@modelcontextprotocol/sdk/server/auth/router.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { Auth } from "./auth";
import type { Store } from "./store";
import { type Cambot, makeServer } from "./tools";

export function makeApp(o: { publicUrl: string; password: string; store: Store; bot: Cambot; log: (line: string) => void }): Express {
	const base = new URL(o.publicUrl);
	const mcp = new URL("/mcp", base);
	const auth = new Auth(o.store, o.password, mcp);
	const app = express();
	app.disable("x-powered-by");
	// NSM's nginx is the one proxy in front.
	app.set("trust proxy", 1);
	app.get("/healthz", (_req, res) => void res.json({ ok: true }));
	app.use(mcpAuthRouter({ provider: auth, issuerUrl: base, resourceServerUrl: mcp, resourceName: "Cambot" }));
	app.post("/signin", express.urlencoded({ extended: false, limit: "10kb" }), (req, res) => auth.signIn(req.body, res));

	app.use("/mcp", requireBearerAuth({ verifier: auth, resourceMetadataUrl: getOAuthProtectedResourceMetadataUrl(mcp) }), express.json({ limit: "1mb" }));
	app.post("/mcp", async (req, res) => {
		// Each request stands alone, so a deploy never breaks a conversation.
		const server = makeServer(o.bot, o.log);
		const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
		res.on("close", () => {
			void transport.close();
			void server.close();
		});
		await server.connect(transport);
		await transport.handleRequest(req, res, req.body);
	});
	app.all("/mcp", (_req, res) => void res.status(405).set("Allow", "POST").json({ jsonrpc: "2.0", error: { code: -32000, message: "Method not allowed." }, id: null }));
	return app;
}
