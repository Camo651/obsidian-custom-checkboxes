import { spawnSync } from "node:child_process";
import esbuild from "esbuild";

const test = process.argv[2] === "test";
const outfile = test ? "dist/test.mjs" : "dist/index.mjs";
await esbuild.build({
	entryPoints: [test ? "test/server.test.ts" : "src/index.ts"],
	outfile,
	bundle: true,
	platform: "node",
	target: "node22",
	format: "esm",
	// The task code asks Obsidian for files. Here it gets a stand-in that uses the disk.
	alias: { obsidian: "./src/obsidian.ts" },
	// Left as they come from npm. Repacking a library that guards sign-in only adds ways to break it.
	external: ["better-auth", "better-auth/*", "@better-auth/*", "@modelcontextprotocol/*", "express", "zod"],
	nodePaths: ["node_modules"],
	banner: { js: 'import{createRequire as __cr}from"node:module";const require=__cr(import.meta.url);' },
	logLevel: "warning",
});
if (test) process.exit(spawnSync(process.execPath, ["--test", "--test-force-exit", outfile], { stdio: "inherit" }).status ?? 1);
