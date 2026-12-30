// node build.mjs (from this folder): checks nothing, writes main.js and styles.css
import { builtinModules } from "node:module";
import esbuild from "esbuild";
import { uiKit } from "obsidian-ui-kit/build";

await esbuild.build({
	entryPoints: ["src/main.ts"],
	bundle: true,
	external: ["obsidian", "electron", "@codemirror/*", "@lezer/*", ...builtinModules],
	format: "cjs",
	target: "es2020",
	minify: true,
	define: { "process.env.NODE_ENV": '"production"' },
	plugins: [uiKit({ prefix: "ttc", styles: "src/styles.css" })],
	outfile: "main.js",
	logLevel: "info",
});
