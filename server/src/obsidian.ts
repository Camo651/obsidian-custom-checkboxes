// The parts of Obsidian the task code uses, working on a folder on disk.
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { isMap, parse, parseDocument } from "yaml";

export class TAbstractFile {
	path = "";
	name = "";
	parent: { path: string } | null = null;
}
export class TFile extends TAbstractFile {
	basename = "";
	extension = "md";
	stat = { ctime: 0, mtime: 0, size: 0 };
}
// Nothing here has a screen. These exist because the shared code imports them.
export class MarkdownView {}
export class Notice {}
export const Platform = { isMobile: false, isPhone: false };
export const setIcon = (): void => {};
export const parseYaml = (s: string): unknown => parse(s);
export const normalizePath = (p: string): string => p.replace(/\/+/g, "/").replace(/^\/|\/$/g, "");
export const getLinkpath = (l: string): string => l.split("|")[0].split("#")[0];

const HEAD = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/;
const noExt = (p: string) => p.replace(/\.md$/, "");
const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Change only the properties that changed, so the rest of the note stays exactly as it was. */
export function editFrontmatter(text: string, fn: (front: Record<string, unknown>) => void): string {
	const head = HEAD.exec(text);
	const doc = parseDocument(head?.[1] ?? "");
	if (doc.errors.length) throw new Error("its properties can't be read");
	const before = (doc.toJS() ?? {}) as Record<string, unknown>;
	const after = structuredClone(before);
	fn(after);
	if (!isMap(doc.contents)) doc.contents = doc.createNode({}) as never;
	let changed = false;
	for (const key of Object.keys(before)) {
		if (key in after) continue;
		doc.delete(key);
		changed = true;
	}
	for (const [key, value] of Object.entries(after)) {
		if (key in before && JSON.stringify(before[key]) === JSON.stringify(value)) continue;
		doc.set(key, doc.createNode(value === undefined ? null : value));
		changed = true;
	}
	if (!changed) return text;
	const yaml = doc.toString({ lineWidth: 0, nullStr: "", flowCollectionPadding: false }).trimEnd().replace(/[ \t]+$/gm, "");
	return `---\n${yaml}\n---\n${head ? text.slice(head[0].length) : text}`;
}

export interface DailyNotes {
	folder?: string;
	format?: string;
	template?: string;
}

export function openVault(root: string, store: Record<string, unknown> = {}) {
	const files = new Map<string, TFile>();
	const text = new Map<string, string>();
	const fronts = new Map<string, Record<string, unknown> | undefined>();
	const links = new Map<string, string[]>();
	const byName = new Map<string, TFile[]>();
	const listeners = new Set<(f: TFile, data: string, cache: unknown) => void>();
	const real = (p: string) => {
		const full = path.resolve(root, p);
		if (!full.startsWith(path.resolve(root) + path.sep)) throw new Error("outside the vault");
		return full;
	};

	const place = (f: TFile, p: string) => {
		files.delete(f.path);
		f.path = p;
		f.name = path.posix.basename(p);
		f.basename = noExt(f.name);
		f.parent = { path: p.split("/").slice(0, -1).join("/") };
		files.set(p, f);
		byName.clear();
		links.clear();
	};
	const add = (p: string) => {
		const f = new TFile();
		place(f, p);
		const s = statSync(real(p));
		f.stat = { ctime: s.ctimeMs, mtime: s.mtimeMs, size: s.size };
		return f;
	};
	// Folders and files that start with a dot aren't indexed, as in the real app.
	const walk = (dir: string) => {
		for (const e of readdirSync(path.join(root, dir), { withFileTypes: true })) {
			if (e.name.startsWith(".")) continue;
			const p = dir ? `${dir}/${e.name}` : e.name;
			if (e.isDirectory()) walk(p);
			else if (e.isFile() && e.name.endsWith(".md")) add(p);
		}
	};
	walk("");

	const read = (f: TFile): string => {
		let t = text.get(f.path);
		if (t === undefined) text.set(f.path, (t = readFileSync(real(f.path), "utf8")));
		return t;
	};
	const write = (f: TFile, t: string) => {
		if (files.get(f.path) !== f) throw new Error(`${f.path} is gone`);
		if (existsSync(real(f.path)) && read(f) === t) return;
		writeFileSync(real(f.path), t);
		text.set(f.path, t);
		fronts.delete(f.path);
		links.delete(f.path);
		f.stat.mtime = Date.now();
		setTimeout(() => listeners.forEach((fn) => fn(f, t, cache(f))), 0);
	};
	const front = (f: TFile): Record<string, unknown> | undefined => {
		if (!fronts.has(f.path)) {
			let found: unknown;
			try {
				const head = HEAD.exec(read(f));
				found = head ? parse(head[1]) : undefined;
			} catch {
				// Obsidian also treats properties it can't read as missing.
			}
			fronts.set(f.path, found && typeof found === "object" && !Array.isArray(found) ? (found as Record<string, unknown>) : undefined);
		}
		return fronts.get(f.path);
	};
	const cache = (f: TFile) => ({ frontmatter: front(f), links: [], sections: [] });
	const named = (name: string): TFile[] => {
		if (!byName.size) {
			for (const f of files.values()) {
				const key = f.basename.toLowerCase();
				byName.set(key, [...(byName.get(key) ?? []), f]);
			}
			for (const list of byName.values()) list.sort((a, b) => a.path.split("/").length - b.path.split("/").length || a.path.localeCompare(b.path));
		}
		return byName.get(name.toLowerCase()) ?? [];
	};
	const dest = (link: string): TFile | null => {
		const want = noExt(normalizePath(link));
		if (!want) return null;
		const exact = files.get(`${want}.md`);
		if (exact) return exact;
		const low = want.toLowerCase();
		return named(want.split("/").pop()!).find((f) => !want.includes("/") || `/${noExt(f.path).toLowerCase()}`.endsWith(`/${low}`)) ?? null;
	};
	const linksIn = (f: TFile): string[] => {
		let l = links.get(f.path);
		if (!l) {
			const body = read(f).replace(/^(```|~~~)[\s\S]*?^\1/gm, "");
			links.set(f.path, (l = [...body.matchAll(/\[\[([^\]|#]+)/g)].flatMap((m) => dest(m[1])?.path ?? [])));
		}
		return l;
	};

	return {
		vault: {
			getMarkdownFiles: () => [...files.values()],
			getAbstractFileByPath: (p: string) => files.get(p) ?? (p && existsSync(real(p)) && statSync(real(p)).isDirectory() ? { path: p } : null),
			cachedRead: async (f: TFile) => read(f),
			read: async (f: TFile) => read(f),
			create: async (p: string, t: string) => {
				if (files.has(p)) throw new Error(`${p} is already there`);
				writeFileSync(real(p), t, { flag: "wx" });
				text.set(p, t);
				fronts.delete(p);
				return add(p);
			},
			createFolder: async (p: string) => void mkdirSync(real(p), { recursive: true }),
			process: async (f: TFile, fn: (t: string) => string) => {
				const next = fn(read(f));
				write(f, next);
				return next;
			},
			modify: async (f: TFile, t: string) => write(f, t),
			on: () => ({}),
			adapter: { read: async (p: string) => readFileSync(real(p), "utf8") },
		},
		metadataCache: {
			getFileCache: cache,
			getFirstLinkpathDest: dest,
			fileToLinktext: (f: TFile) => (named(f.basename).length > 1 ? noExt(f.path) : f.basename),
			on: (name: string, fn: (f: TFile, data: string, cache: unknown) => void) => {
				if (name === "changed") listeners.add(fn);
				return fn;
			},
			offref: (fn: (f: TFile, data: string, cache: unknown) => void) => void listeners.delete(fn),
			get resolvedLinks() {
				return Object.fromEntries([...files.values()].map((f) => [f.path, Object.fromEntries(linksIn(f).map((p) => [p, 1]))]));
			},
		},
		fileManager: {
			processFrontMatter: async (f: TFile, fn: (front: Record<string, unknown>) => void) => write(f, editFrontmatter(read(f), fn)),
			trashFile: async (f: TFile) => {
				rmSync(real(f.path));
				files.delete(f.path);
				text.delete(f.path);
				byName.clear();
				links.clear();
			},
			// Obsidian fixes the links to a note when it's renamed, so this does too.
			renameFile: async (f: TFile, to: string) => {
				if (files.has(to) || existsSync(real(to))) throw new Error(`${to} is already there`);
				const old = [noExt(f.path), f.basename];
				const sources = [...files.values()].filter((s) => linksIn(s).includes(f.path));
				const t = read(f);
				renameSync(real(f.path), real(to));
				text.delete(f.path);
				fronts.delete(f.path);
				place(f, to);
				text.set(to, t);
				const name = named(f.basename).length > 1 ? noExt(to) : f.basename;
				const link = new RegExp(`\\[\\[(?:${old.map(escape).join("|")})(?=[\\]|#])`, "g");
				for (const s of sources) write(s, read(s).replace(link, () => `[[${name}`));
			},
		},
		workspace: { getLeavesOfType: () => [] },
		internalPlugins: {
			getPluginById: () => {
				try {
					return { instance: { options: JSON.parse(readFileSync(real(".obsidian/daily-notes.json"), "utf8")) as DailyNotes } };
				} catch {
					return null;
				}
			},
		},
		loadLocalStorage: (k: string) => store[k] ?? null,
		saveLocalStorage: (k: string, v: unknown) => void (store[k] = v),
	};
}
