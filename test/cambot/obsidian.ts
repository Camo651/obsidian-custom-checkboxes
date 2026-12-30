// Just enough Obsidian to run the real task code on a vault held in memory.
import { parse, stringify } from "yaml";

export class TAbstractFile {
	path = "";
	name = "";
	parent: { path: string } | null = null;
}
export class TFile extends TAbstractFile {
	basename = "";
	extension = "md";
	stat = { ctime: 0, mtime: Date.now(), size: 0 };
}
export class MarkdownView {}
export class Plugin {}
export class Modal {}
export class ItemView {}
export class Notice {}
export const Platform = { isMobile: false, isPhone: false };
export const parseYaml = (s: string) => parse(s);
export const normalizePath = (p: string) => p.replace(/\/+/g, "/").replace(/^\/|\/$/g, "");
export const getLinkpath = (l: string) => l.split("|")[0].split("#")[0];
export const setIcon = () => {};
export const requestUrl = () => {};

const HEAD = /^---\n([\s\S]*?)\n---\n?/;

export function makeApp(seed: Record<string, string>) {
	const text = new Map(Object.entries(seed));
	const files = new Map<string, TFile>();
	const add = (path: string) => {
		const f = new TFile();
		place(f, path);
		return f;
	};
	const place = (f: TFile, path: string) => {
		files.delete(f.path);
		f.path = path;
		f.name = path.split("/").pop()!;
		f.basename = f.name.replace(/\.md$/, "");
		f.parent = { path: path.split("/").slice(0, -1).join("/") };
		files.set(path, f);
	};
	// Folders that start with a dot aren't indexed, as in the real app.
	for (const p of text.keys()) if (!p.startsWith(".")) add(p);
	const front = (f: TFile) => {
		const m = HEAD.exec(text.get(f.path) ?? "");
		return m ? (parse(m[1]) as Record<string, unknown>) : undefined;
	};
	const dest = (link: string) => files.get(link) ?? files.get(`${link}.md`) ?? [...files.values()].find((f) => f.basename.toLowerCase() === link.split("/").pop()!.toLowerCase()) ?? null;
	const folders = new Set<string>();
	const store: Record<string, unknown> = {};
	const app: any = {
		text,
		vault: {
			getMarkdownFiles: () => [...files.values()],
			getAbstractFileByPath: (p: string) => files.get(p) ?? (folders.has(p) || [...files.keys()].some((k) => k.startsWith(`${p}/`)) ? { path: p } : null),
			cachedRead: async (f: TFile) => text.get(f.path) ?? "",
			read: async (f: TFile) => text.get(f.path) ?? "",
			create: async (p: string, t: string) => (text.set(p, t), add(p)),
			createFolder: async (p: string) => void folders.add(p),
			process: async (f: TFile, fn: (t: string) => string) => void text.set(f.path, fn(text.get(f.path)!)),
			modify: async (f: TFile, t: string) => void text.set(f.path, t),
			on: () => ({}),
			adapter: { read: async (p: string) => { if (!text.has(p)) throw new Error("missing"); return text.get(p); } },
		},
		metadataCache: {
			getFileCache: (f: TFile) => ({ frontmatter: front(f), links: [], sections: [] }),
			getFirstLinkpathDest: dest,
			on: (_: string, fn: (f: TFile, d: string, c: unknown) => void) => { const t = setInterval(() => files.forEach((f) => fn(f, "", { frontmatter: front(f) })), 5); return t; },
			offref: (t: number) => clearInterval(t),
			fileToLinktext: (f: TFile) => f.basename,
			get resolvedLinks() {
				return Object.fromEntries(
					[...files.keys()].map((p) => [p, Object.fromEntries([...(text.get(p) ?? "").matchAll(/\[\[([^\]|#]+)/g)].flatMap((m) => (dest(m[1]) ? [[dest(m[1])!.path, 1]] : [])))]),
				);
			},
		},
		fileManager: {
			processFrontMatter: async (f: TFile, fn: (fm: Record<string, unknown>) => void) => {
				const fm = front(f) ?? {};
				fn(fm);
				text.set(f.path, `---\n${stringify(fm)}---\n${(text.get(f.path) ?? "").replace(HEAD, "")}`);
			},
			trashFile: async (f: TFile) => (text.delete(f.path), files.delete(f.path)),
			renameFile: async (f: TFile, to: string) => {
				const t = text.get(f.path)!;
				text.delete(f.path);
				text.set(to, t);
				place(f, to);
			},
		},
		workspace: { getLeavesOfType: () => [] },
		internalPlugins: { getPluginById: () => ({ instance: { options: { folder: "Daily", format: "YYYY-MM-DD" } } }) },
		loadLocalStorage: (k: string) => store[k] ?? null,
		saveLocalStorage: (k: string, v: unknown) => void (store[k] = JSON.parse(JSON.stringify(v))),
	};
	return app;
}
