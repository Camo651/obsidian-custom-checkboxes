import assert from "node:assert/strict";
import { test } from "node:test";
import { addLines } from "../../src/cambot/vault";
import { change, day, result, say, use, world } from "./world";

const settle = () => new Promise((r) => setTimeout(r, 20));
const front = (w: ReturnType<typeof world>, id: string) => w.tasks.getTask(id)!.frontmatter;

test("a ramble checks off, moves, creates and notes, then undo puts every file back", async () => {
	const w = world([
		() => change({
			update: [["t-ply", "status", "done"], ["t-plan", "scheduled", day(3)]],
			create: [{ title: "Order shelf brackets", complete_by: day(2), project: "Workshop" }],
			append: [{ note: "today", heading: "Thoughts", text: "The planer is loud." }],
		}),
		() => say("Sorted."),
	]);
	const before = new Map(w.app.text);
	await w.session.send("picked up the plywood…");
	assert.equal(front(w, "t-ply").status, "done");
	assert.equal(front(w, "t-plan").scheduled, day(3));
	assert.match(w.app.text.get(`Daily/${day(3)}.md`), /## Todo\n- \[\[Set up the planer\]\]/, "its line moved too");
	assert.match(w.app.text.get(`Daily/${day(0)}.md`), /Mine\.\nThe planer is loud\.\n\n## Later/);
	assert.match(w.app.text.get("Tasks/Order shelf brackets.md"), /project: "\[\[Workshop\]\]"/);
	const [request] = w.session.requests;
	assert.equal(request.done.length, 4);
	assert.deepEqual(await w.session.undo(request), []);
	assert.equal(w.app.text.has("Tasks/Order shelf brackets.md"), false);
	assert.equal(front(w, "t-ply").status, "open");
	assert.equal(front(w, "t-ply").completedDate, undefined);
	assert.equal(front(w, "t-plan").scheduled, day(0));
	const lines = (t: string) => t.split("\n").filter(Boolean).sort();
	for (const d of [0, 3]) assert.deepEqual(lines(w.app.text.get(`Daily/${day(d)}.md`)), lines(before.get(`Daily/${day(d)}.md`)!));
});

test("four tasks wait for a yes, across several calls, and unticked ones are left alone", async () => {
	const w = world([
		() => change({ update: [["t-vet", "scheduled", day(5)], ["t-wall", "scheduled", day(5)]] }),
		() => change({ update: [["t-paint", "scheduled", day(5)], ["t-ply", "scheduled", day(5)]] }),
		(b) => say(result(b)),
	]);
	const sent = w.session.send("clear tomorrow");
	await settle();
	assert.equal(w.session.state.at, "approving");
	assert.equal(front(w, "t-vet").scheduled, day(5), "the first two were small");
	assert.equal(front(w, "t-paint").scheduled, day(1), "nothing more until a yes");
	w.session.toggle("t-ply");
	w.session.approve();
	await sent;
	assert.equal(front(w, "t-paint").scheduled, day(5));
	assert.equal(front(w, "t-ply").scheduled, day(0));
	assert.match(JSON.stringify(w.session.items), /turned down: Pick up plywood/);
});

test("yes can be said; anything else is a no that Claude hears", async () => {
	const big = () => change({ update: ["t-vet", "t-wall", "t-paint", "t-ply"].map((t) => [t, "status", "someday"] as [string, string, string]) });
	const a = world([big, () => say("ok")]);
	const one = a.session.send("park it all");
	await settle();
	await a.session.send("Yes, go ahead.");
	await one;
	assert.equal(front(a, "t-vet").status, "someday");
	const b = world([big, (body) => say(result(body))]);
	const two = b.session.send("park it all");
	await settle();
	await b.session.send("yes but not the vet");
	await two;
	assert.equal(front(b, "t-wall").status, "open");
	assert.match(JSON.stringify(b.session.items), /yes but not the vet/);
});

test("a question waits for the answer", async () => {
	const w = world([() => use("ask_user", { question: "Which one?", choices: ["Set up", "Sell"] }), (b) => (assert.equal(result(b), "The user said: Sell"), change({ update: [["t-sell", "status", "done"]] }))]);
	const sent = w.session.send("planer is done");
	await settle();
	assert.equal(w.session.state.at, "asking");
	await w.session.send("Sell");
	await sent;
	assert.equal(front(w, "t-sell").status, "done");
	assert.equal(w.session.state.at, "ready");
});

test("made-up tasks, projects, dates and statuses are refused, and the rest still happens", async () => {
	const w = world([
		() => change({ update: [["t-nope", "status", "done"], ["t-vet", "scheduled", "2026-02-31"], ["t-vet", "status", "finished"], ["t-vet", "project", "Garden"], ["t-water", "scheduled", day(4)], ["t-wall", "status", "done"]], create: [{ title: "X", project: "Garden" }], append: [{ note: "Nowhere", heading: "", text: "x" }] }),
		(b) => say(result(b)),
	]);
	await w.session.send("go");
	const out = JSON.stringify(w.session.items);
	assert.equal(out.match(/Refused/g)?.length, 7);
	assert.equal(front(w, "t-wall").status, "done");
	assert.equal(front(w, "t-vet").scheduled, day(1));
});

test("a repeating task is checked off for today and can be undone", async () => {
	const w = world([() => change({ update: [["t-water", "status", "done"]] })]);
	await w.session.send("watered the plants");
	assert.equal(w.session.requests.length, 1, JSON.stringify(w.calls[1]?.messages[2]));
	assert.equal(front(w, "t-water").status, "active");
	assert.equal((front(w, "t-water").instances as string[]).length, 1);
	assert.deepEqual(await w.session.undo(w.session.requests[0]), []);
	assert.deepEqual(front(w, "t-water").instances, []);
	assert.equal(front(w, "t-water").scheduled, day(-3));
});

test("undo leaves alone what the user changed since", async () => {
	const w = world([() => change({ update: [["t-vet", "scheduled", day(4)]], create: [{ title: "New one" }], append: [{ note: "House", heading: "", text: "Hello" }] })]);
	await w.session.send("go");
	await w.tasks.setScheduled("t-vet", day(6));
	w.app.text.set("Projects/House.md", w.app.text.get("Projects/House.md").replace("Hello", "Hello there"));
	w.app.text.set("Tasks/New one.md", `${w.app.text.get("Tasks/New one.md")}\nmy words\n`.replace(/(---\n)([^-]*)$/, "$1my words\n"));
	const why = await w.session.undo(w.session.requests[0]);
	assert.equal(why.length, 3);
	assert.equal(front(w, "t-vet").scheduled, day(6));
	assert.ok(w.app.text.has("Tasks/New one.md"));
});

test("the key failing gives the words back and the chat still works", async () => {
	const w = world([() => 401, () => say("hi")]);
	await w.session.send("a long ramble");
	assert.equal(w.session.draft, "a long ramble");
	assert.deepEqual(w.session.items.map((i) => i.kind), ["problem"]);
	await w.session.send("a long ramble");
	assert.equal(w.calls[1].messages.length, 1);
	assert.match(w.calls[1].messages[0].content[0].text, /t-ply \| open \| on /);
});

test("dropping out halfway keeps the conversation usable", async () => {
	const w = world([() => change({ update: [["t-vet", "status", "done"]] }), () => 400, () => say("ok")]);
	await w.session.send("vet is done");
	assert.match(JSON.stringify(w.session.items), /What's listed above was done/);
	await w.session.send("carry on");
	const roles = w.calls[2].messages.map((m: any) => m.role);
	assert.deepEqual(roles, ["user", "assistant", "user", "user"]);
});

test("stopping while Claude waits answers every open call", async () => {
	const w = world([() => use("ask_user", { question: "Which?", choices: [] }), () => say("ok")]);
	void w.session.send("hm");
	await settle();
	w.session.stop();
	assert.equal(w.session.state.at, "ready");
	await w.session.send("never mind");
	assert.equal(w.calls[1].messages[2].content[0].type, "tool_result");
	assert.equal(w.session.state.at, "ready");
});

test("later messages carry only what changed, and Cambot's edits are marked as its own", async () => {
	const w = world([() => change({ update: [["t-vet", "status", "done"]] }), () => say("ok"), () => say("ok")]);
	const by: unknown[] = [];
	const queue = w.tasks.history.queue;
	w.tasks.history.queue = (f, b, a, at, m) => (by.push((w.tasks.history as any).actor), queue.call(w.tasks.history, f, b, a, at, m));
	await w.session.send("vet is done");
	await w.tasks.setScheduled("t-sell", day(2));
	await w.session.send("what else");
	const text = w.calls[2].messages[4].content[0].text;
	assert.match(text, /Tasks as they are now:\nt-sell/);
	assert.doesNotMatch(text, /t-ply/);
	assert.equal(by[0], "cambot");
	assert.equal(by[by.length - 1], "user");
	assert.match(w.calls[0].system[0].text, /Be a good partner/);
});

test("dot folders can only be read inside .bot", async () => {
	const w = world();
	assert.equal(await w.vault.readNote(".bot/Goals/Life goals.md"), "Be a good partner.");
	assert.match(await w.vault.readNote(".bot/../.obsidian/x.md"), /No note/);
	assert.match(await w.vault.readNote(".obsidian/app.md"), /No note/);
});

test("added text stays out of the history block", () => {
	assert.deepEqual(addLines(["## A", "x", "", "```history", "y", "```"], "a", ["new"]), ["## A", "x", "new", "", "```history", "y", "```"]);
	assert.deepEqual(addLines(["## Thoughts"], "Thoughts", ["new"]), ["## Thoughts", "new"]);
});
