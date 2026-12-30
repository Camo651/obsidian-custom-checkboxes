import "kit-stub";
import { mountRoot } from "obsidian-ui-kit";
import { createElement } from "react";
import { CambotPanel as Panel } from "../../src/cambot/CambotPanel";
import { change, day, say, use, world } from "./world";
const w = window as any;
w.start = (name: string, drawer: boolean) => {
	const slow = (r: any) => r;
	const scripts: Record<string, any[]> = {
		ramble: [() => slow(change({ update: [["t-ply", "status", "done"], ["t-plan", "scheduled", day(3)]], create: [{ title: "Order shelf brackets", complete_by: day(2) }] })), () => say("All sorted. The brackets are due Friday since you said before the weekend.")],
		big: [() => change({ update: ["t-vet", "t-wall", "t-paint", "t-sell"].map((t) => [t, "scheduled", day(5)] as [string, string, string]) }), () => say("Moved three. The old planer stays where it was.")],
		ask: [() => use("ask_user", { question: "Two tasks mention the planer. Which one is done?", choices: ["Set up the planer", "Sell the old planer"] }), () => change({ update: [["t-sell", "status", "done"]] }), () => say("Checked off.")],
		bad: [() => 401],
	};
	const it = world(scripts[name]);
	w.world = it;
	w.opened = [];
	mountRoot(document.getElementById("pane")!, createElement(Panel, { session: it.session, actions: { open: (d: any) => w.opened.push(d.title), say: (t: string) => w.opened.push(`say ${t}`) }, drawer }));
};
