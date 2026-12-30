import { SettingsStore } from "../../src/state/SettingsStore";
import { TaskNoteService } from "../../src/tasks/TaskNoteService";
import { Claude, type Reply } from "../../src/cambot/claude";
import { type Request, Session } from "../../src/cambot/session";
import { today, VaultTools } from "../../src/cambot/vault";
import { makeApp } from "./obsidian";

export const day = (n: number) => {
	const d = new Date();
	return today(new Date(d.getFullYear(), d.getMonth(), d.getDate() + n, 12));
};
const task = (id: string, title: string, more: Record<string, string> = {}) =>
	`---\ntaskId: ${id}\ntitle: ${JSON.stringify(title)}\nstatus: open\nblockedBy: []\n${Object.entries(more).map(([k, v]) => `${k}: ${v}\n`).join("")}tags:\n  - task\n---\n\n`;

export function world(script: ((body: any) => Partial<Reply> | number)[] = []) {
	const app = makeApp({
		"Tasks/Pick up plywood.md": task("t-ply", "Pick up plywood", { scheduled: day(0), project: '"[[Workshop]]"' }),
		"Tasks/Set up the planer.md": task("t-plan", "Set up the [planer](https://example.org)", { scheduled: day(0) }),
		"Tasks/Sell the old planer.md": task("t-sell", "Sell the old planer"),
		"Tasks/Call the vet.md": task("t-vet", "Call the vet", { scheduled: day(1) }),
		"Tasks/Sort the tool wall.md": task("t-wall", "Sort the tool wall", { scheduled: day(1) }),
		"Tasks/Paint the bookcase.md": task("t-paint", "Paint the bookcase", { scheduled: day(1) }),
		"Tasks/Old thing.md": task("t-old", "Old thing", { completedDate: "2026-01-02" }).replace("status: open", "status: done"),
		"Tasks/Water the plants.md": task("t-water", "Water the plants").replace("status: open", `status: active\nrecurrence: FREQ=DAILY\nrecurrenceMode: carry\nrecurrenceStart: ${day(-3)}\ninstances: []\nscheduled: ${day(-3)}`),
		"Projects/Workshop.md": "---\ntype: project\nstatus: active\n---\nBenches.\n",
		"Projects/House.md": "---\ntype: project\nstatus: active\n---\n",
		[`Daily/${day(0)}.md`]: `## Todo\n- [[Set up the planer]]\n- [[Pick up plywood]]\n\n## Thoughts\nMine.\n\n## Later\nx\n`,
		[`Daily/${day(3)}.md`]: "## Todo\n\n## Thoughts\n",
		".bot/Goals/Life goals.md": "Be a good partner.",
	});
	const settings = SettingsStore.hydrate(
		{ variants: ["|Empty", "/|In Progress", "x|Done|1", "-|Cancelled|1", "s|Someday"].map((v) => { const [character, name, completed] = v.split("|"); return { id: name, character, name, svg: "", completed: !!completed }; }), enableTaskNotes: true } as any,
		async () => {},
	);
	(globalThis as any).window ??= globalThis;
	const tasks = new TaskNoteService(app, settings);
	tasks.rebuildIndex();
	const calls: any[] = [];
	let step = 0;
	const claude = new Claude(
		async (req) => {
			const body = JSON.parse(req.body);
			calls.push(body);
			const r = script[step++]?.(body) ?? say("Done.");
			return typeof r === "number" ? { status: r, json: { error: { message: "x" } } } : { status: 200, json: { usage: { output_tokens: 100 }, stop_reason: r.content?.some((b) => b.type === "tool_use") ? "tool_use" : "end_turn", ...r } };
		},
		() => "key",
		async () => {},
	);
	const vault = new VaultTools(app, tasks);
	let kept: Request[] = [];
	const news: string[] = [];
	const session = new Session(claude, vault, { load: () => JSON.parse(JSON.stringify(kept)), save: (r) => void (kept = r) }, (t) => void news.push(t));
	return { app, tasks, vault, session, calls, news };
}
export const say = (text: string) => ({ content: [{ type: "text", text }] });
let n = 0;
export const use = (name: string, input: object) => ({ content: [{ type: "tool_use", id: `u${++n}`, name, input }] });
export const change = (c: { create?: object[]; update?: [string, string, string][]; append?: object[] }) =>
	use("apply_changes", {
		create: (c.create ?? []).map((t) => ({ title: "", scheduled: "", complete_by: "", project: "", estimate: "", body: "", ...t })),
		update: (c.update ?? []).map(([task, field, value]) => ({ task, field, value })),
		append: c.append ?? [],
	});
export const result = (body: any) => body.messages[body.messages.length - 1].content[0].content as string;
