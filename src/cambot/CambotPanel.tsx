import { Button, Icon, IconButton, TextButton, useAutoGrow } from "obsidian-ui-kit";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import type { Item, Request, Session } from "./session";
import type { Done, Planned } from "./vault";

export interface Actions {
	open: (d: Done) => void;
	say: (text: string) => void;
}

function heading(planned: Planned[], n: number): { ask: string; verb: string } {
	const same = planned.every((p) => p.edits.length === 1 && p.edits[0].field === planned[0].edits[0].field && p.edits[0].value === planned[0].edits[0].value);
	const { field, value } = planned[0].edits[0];
	const verb = same && field === "scheduled" && value ? "Move" : same && field === "status" && value === "done" ? "Check off" : "Change";
	const to = verb === "Move" ? ` to ${planned[0].summary.replace("Moved to ", "")}` : "";
	return { ask: `${verb} ${planned.length} tasks${to}?`, verb: `${verb} ${n}` };
}

function Changes({ request, session, actions }: { request: Request; session: Session; actions: Actions }) {
	const left = request.done.filter((d) => !d.undone).length;
	const undo = (only?: Done) => void session.undo(request, only).then((why) => why.forEach(actions.say));
	return (
		<div className="ccb-cam-changes">
			{request.done.map((d, i) => (
				<div key={i} className={`ccb-cam-change${d.undone ? " is-undone" : ""}`}>
					<Icon name={d.do === "create" ? "plus" : d.do === "append" ? "text" : d.edits.some((e) => e.field === "status" && e.to === "done") ? "check" : "arrow-right"} />
					<button type="button" className="ccb-cam-change-text" onClick={() => actions.open(d)}>
						<strong>{d.title}</strong>
						<span>{d.undone ? "Undone" : d.note}</span>
					</button>
					{!d.undone && request.done.length > 1 && <IconButton icon="undo-2" label={`Undo ${d.title}`} tone="quiet" onClick={() => undo(d)} />}
				</div>
			))}
			{left > 0 && (
				<TextButton onClick={() => undo()}>{left > 1 ? "Undo all" : "Undo"}</TextButton>
			)}
		</div>
	);
}

function Row({ item, session, actions }: { item: Item; session: Session; actions: Actions }) {
	if (item.kind === "changes") return <Changes request={item.request} session={session} actions={actions} />;
	return (
		<div className={`ccb-cam-say is-${item.kind}`} role={item.kind === "problem" ? "alert" : undefined}>
			{item.text}
		</div>
	);
}

export function CambotPanel({ session, actions, drawer }: { session: Session; actions: Actions; drawer: boolean }) {
	useSyncExternalStore(session.subscribe, session.getVersion);
	const { state, items } = session;
	const [text, setText] = useState(session.draft);
	const box = useRef<HTMLTextAreaElement | null>(null);
	const end = useRef<HTMLDivElement | null>(null);
	useAutoGrow(box, [text], 2);
	// A message that couldn't be sent comes back to the box.
	useEffect(() => {
		if (session.draft) setText((now) => now || session.draft);
	}, [session.draft]);
	useEffect(() => {
		void end.current?.scrollIntoView({ block: "nearest" });
	}, [items.length, state]);
	const send = () => {
		if (!text.trim() || state.at === "working") return;
		const said = text;
		setText("");
		void session.send(said);
	};
	const kept = state.at === "approving" ? state.planned.length - state.off.size : 0;

	return (
		<div className={`ccb-cam-panel${drawer ? " is-drawer" : ""}${items.length ? "" : " is-empty"}`}>
			{items.length > 0 && (
				<div className="ccb-cam-top">
					<span className="ccb-cam-dim">{session.spent > 0 && `About ${Math.max(1, Math.round(session.spent * 100))}¢ so far`}</span>
					<TextButton onClick={() => session.startOver()}>Start over</TextButton>
				</div>
			)}
			<div className="ccb-cam-log" aria-live="polite">
				{items.length === 0 && (
					<div className="ccb-cam-dim ccb-cam-hello">
						Ramble about your day. What's done, what moved, what came up. Dictation works too.
					</div>
				)}
				{items.map((item, i) => (
					<Row key={i} item={item} session={session} actions={actions} />
				))}
				{state.at === "asking" && state.choices.length > 0 && (
					<div className="ccb-cam-choices">
						{state.choices.map((c) => (
							<Button key={c} onClick={() => void session.send(c)}>
								{c}
							</Button>
						))}
					</div>
				)}
				{state.at === "approving" && (
					<div className="ccb-cam-card">
						<strong>{heading(state.planned, kept).ask}</strong>
						{state.planned.map((p) => (
							<label key={p.id}>
								<input type="checkbox" checked={!state.off.has(p.id)} onChange={() => session.toggle(p.id)} />
								<span>
									{p.title}
									{heading(state.planned, kept).verb.startsWith("Change") && <span className="ccb-cam-dim">{p.summary.replace(/Moved to/g, "Move to").replace(/Checked off/g, "Check off")}</span>}
								</span>
							</label>
						))}
						<div className="ccb-cam-foot">
							<Button onClick={() => session.decline()}>Not now</Button>
							<Button kind="primary" disabled={!kept} onClick={() => session.approve()}>
								{heading(state.planned, kept).verb}
							</Button>
						</div>
					</div>
				)}
				{state.at === "working" && (
					<div className="ccb-cam-busy" role="status">
						<span className="ccb-cam-spinner" />
						{state.doing}…
						<TextButton onClick={() => session.stop()}>Stop</TextButton>
					</div>
				)}
				<div ref={end} />
			</div>
			<div className="ccb-cam-box">
				<textarea
					ref={box}
					rows={items.length ? 2 : 5}
					value={text}
					autoFocus
					placeholder={state.at === "approving" ? "Say yes, or what to change" : items.length ? "Say more" : "Picked up the plywood. Move the planer to Saturday…"}
					onChange={(e) => {
						setText(e.target.value);
						session.draft = e.target.value;
					}}
					onKeyDown={(e) => {
						if (e.key === "Enter" && (e.metaKey || e.ctrlKey) && !e.nativeEvent.isComposing) {
							e.preventDefault();
							send();
						}
					}}
				/>
				<Button kind="primary" disabled={!text.trim() || state.at === "working"} onClick={send}>
					Send
				</Button>
			</div>
		</div>
	);
}
