import { type CSSProperties, useEffect, useState } from "react";
import { Notice } from "obsidian";
import { SettingRow, Toggle } from "obsidian-ui-kit";
import {
	DEFAULT_SETTINGS,
	type CheckboxVariant,
	type CustomCheckboxesSettings,
} from "../../types";
import { makeId } from "../../utils";
import { ensureEmptyVariant } from "../../state/SettingsStore";
import { loadKey, saveKey } from "../../cambot/CambotView";
import { useApp, useSettingsStore } from "../contexts";
import { useSettings } from "../hooks/useSettings";
import { VariantCard } from "./VariantCard";
import { DEFAULT_SVG_CHECK } from "../../icons";

const variantListStyle: CSSProperties = {
	display: "flex",
	flexDirection: "column",
	gap: "0.75rem",
	marginTop: "1rem",
};

const variantActionsStyle: CSSProperties = {
	marginTop: "1rem",
	display: "flex",
	gap: "0.5rem",
	alignItems: "center",
	flexWrap: "wrap",
};

/** Saved on this device as it's typed, never in the plugin's synced settings. */
function ApiKeyField() {
	const app = useApp();
	const [key, setKey] = useState(() => loadKey(app));
	return (
		<input
			type="password"
			autoComplete="off"
			placeholder="sk-ant-…"
			aria-label="Claude API key"
			value={key}
			onChange={(e) => {
				setKey(e.target.value);
				saveKey(app, e.target.value);
			}}
		/>
	);
}

/** Top-level settings view. Reads/writes through the SettingsStore so any
 *  changes here propagate to every mounted checkbox automatically. */
export function SettingsView() {
	const settings = useSettings();
	const store = useSettingsStore();

	const update = (
		producer: (s: CustomCheckboxesSettings) => CustomCheckboxesSettings,
	) => store.setState(producer);

	// Self-heal: the empty (" ") variant must always exist. If it was somehow
	// removed from saved data, re-add it the moment the user opens settings.
	useEffect(() => {
		update((s) => {
			const next = ensureEmptyVariant(s.variants);
			return next === s.variants ? s : { ...s, variants: next };
		});
	}, []);

	const updateVariant = (
		index: number,
		patch: Partial<CheckboxVariant>,
	) =>
		update((s) => ({
			...s,
			variants: s.variants.map((v, i) =>
				i === index ? { ...v, ...patch } : v,
			),
		}));

	const moveVariant = (index: number, dir: -1 | 1) =>
		update((s) => {
			const variants = s.variants.slice();
			const j = index + dir;
			if (j < 0 || j >= variants.length) return s;
			[variants[index], variants[j]] = [variants[j], variants[index]];
			return { ...s, variants };
		});

	const deleteVariant = (index: number) =>
		update((s) => ({
			...s,
			variants: s.variants.filter((_, i) => i !== index),
		}));

	const addVariant = () =>
		update((s) => ({
			...s,
			variants: [
				...s.variants,
				{
					id: makeId(),
					character: "",
					name: "New variant",
					svgSource: DEFAULT_SVG_CHECK,
					completed: false,
					color: "",
				},
			],
		}));

	const resetVariants = () => {
		// Destructive — confirm before nuking the user's customizations.
		// `window.confirm` is sufficient here; a custom Modal would be
		// overkill for a settings panel action.
		const ok = window.confirm(
			"Reset all variants to defaults? Your current variant list will be replaced.",
		);
		if (!ok) return;
		// Shallow-clone each default variant so future edits don't mutate
		// the DEFAULT_SETTINGS constant.
		update((s) => ({
			...s,
			variants: DEFAULT_SETTINGS.variants.map((v) => ({ ...v })),
		}));
		new Notice("Variants reset to defaults.");
	};

	return (
		<div className="ccb-settings">
			<h2>Custom Checkboxes</h2>

			<SettingRow name="Enable in Reading view">
				<Toggle
					checked={settings.enableReadingView}
					onChange={(v) => {
						update((s) => ({ ...s, enableReadingView: v }));
						new Notice(
							"Reload Obsidian to apply Reading view toggle.",
						);
					}}
				/>
			</SettingRow>

			<SettingRow name="Enable in Live Preview / Source">
				<Toggle
					checked={settings.enableLivePreview}
					onChange={(v) => {
						update((s) => ({ ...s, enableLivePreview: v }));
						new Notice(
							"Reload Obsidian to apply Live Preview toggle.",
						);
					}}
				/>
			</SettingRow>

			<SettingRow
				name="Bounce animation"
				desc="Play a small bounce on the icon whenever a checkbox's character changes."
			>
				<Toggle
					checked={settings.enableBounceAnimation}
					onChange={(v) =>
						update((s) => ({
							...s,
							enableBounceAnimation: v,
						}))
					}
				/>
			</SettingRow>

			<h3>Cambot</h3>
			<SettingRow
				name="Claude API key"
				desc="Lets Cambot update your tasks when you talk to it. Kept on this device only and never synced, so add it on each device. Your open tasks, and any notes it reads, are sent to Claude."
			>
				<ApiKeyField />
			</SettingRow>

			<h3>Task notes</h3>
			<SettingRow
				name="Task notes"
				desc="Give each checkbox task its own note with dates, blockers and a project. Clicking a task's text opens it in the sidebar."
			>
				<Toggle
					checked={settings.enableTaskNotes}
					onChange={(v) =>
						update((s) => ({ ...s, enableTaskNotes: v }))
					}
				/>
			</SettingRow>

			<SettingRow
				name="Homepage in new tabs"
				desc="Show the homepage (in progress, today, next best tasks and suggestions to review) instead of Obsidian's empty new tab."
			>
				<Toggle
					checked={settings.homepageInNewTabs}
					onChange={(v) =>
						update((s) => ({ ...s, homepageInNewTabs: v }))
					}
				/>
			</SettingRow>

			<SettingRow
				name="Menu follows your finger"
				desc="Touch only. When you flick into a field of the task menu, its title lands under your finger; when you flick back out, the field you left lands under your finger again, ready to flick back in."
			>
				<Toggle
					checked={settings.lineUpAfterFlickBack}
					onChange={(v) =>
						update((s) => ({ ...s, lineUpAfterFlickBack: v }))
					}
				/>
			</SettingRow>

			<SettingRow
				name="Record note timelines"
				desc="Keep a history of title and property changes in a block at the end of the note. New tasks get one; for any other note, run Add a timeline to this note. If you turn this off and on again, only the overall difference is added."
			>
				<Toggle
					checked={settings.historyRecord}
					onChange={(v) =>
						update((s) => ({ ...s, historyRecord: v }))
					}
				/>
			</SettingRow>

			<SettingRow
				name="Show note timelines"
				desc="Draw the timeline and its comments in notes and the task sidebar. Turning this off hides them and deletes nothing."
			>
				<Toggle
					checked={settings.historyShow}
					onChange={(v) =>
						update((s) => ({ ...s, historyShow: v }))
					}
				/>
			</SettingRow>

			<SettingRow
				name="Timeline order"
				desc="Which end of a note's timeline comes first."
			>
				<select
					className="dropdown"
					value={settings.historyOrder}
					onChange={(e) => {
						const value = e.target.value === "newest" ? "newest" : "oldest";
						update((s) => ({ ...s, historyOrder: value }));
					}}
				>
					<option value="oldest">Oldest first</option>
					<option value="newest">Newest first</option>
				</select>
			</SettingRow>

			<SettingRow
				name="Hidden in timelines"
				desc="Properties that are recorded but not shown, separated by commas."
			>
				<textarea
					rows={3}
					value={settings.historyHidden}
					onChange={(e) => {
						const value = e.target.value;
						update((s) => ({ ...s, historyHidden: value }));
					}}
				/>
			</SettingRow>

			<SettingRow
				name="Timeline day"
				desc="When your day starts and ends in the day timeline (command: Open day timeline). Tasks flow into the free time between these, in the order of the day's list."
			>
				<span className="ccb-timeline-hours">
					<input
						type="time"
						value={settings.timelineDayStart}
						onChange={(e) => {
							const value = e.target.value;
							if (value) update((s) => ({ ...s, timelineDayStart: value }));
						}}
					/>
					<span>to</span>
					<input
						type="time"
						value={settings.timelineDayEnd}
						onChange={(e) => {
							const value = e.target.value;
							if (value) update((s) => ({ ...s, timelineDayEnd: value }));
						}}
					/>
				</span>
			</SettingRow>

			<SettingRow
				name="Grace after an estimate"
				desc="Minutes after a started task's estimate runs out during which marking it Done still counts the real finish time. Later than that (or on another day), the finish is saved as the estimated end and marked as a guess."
			>
				<span className="ccb-timeline-hours">
					<input
						type="number"
						min={0}
						max={1440}
						value={settings.timelineGraceMinutes}
						onChange={(e) => {
							const n = Number(e.target.value);
							if (Number.isFinite(n) && n >= 0 && n <= 1440) update((s) => ({ ...s, timelineGraceMinutes: Math.round(n) }));
						}}
					/>
					<span>min</span>
				</span>
			</SettingRow>

			<SettingRow
				name="Focus per task"
				desc="How much of your focus a Partial and a Background task take, out of 100%. Full tasks and calendar events take all of it. The timeline only overlaps tasks while they add up to 100% or less."
			>
				<span className="ccb-timeline-hours">
					<span>Partial</span>
					<input
						type="number"
						min={0}
						max={100}
						value={settings.focusPartial}
						onChange={(e) => {
							const n = Number(e.target.value);
							if (Number.isFinite(n) && n >= 0 && n <= 100) update((s) => ({ ...s, focusPartial: n }));
						}}
					/>
					<span>Background</span>
					<input
						type="number"
						min={0}
						max={100}
						value={settings.focusBackground}
						onChange={(e) => {
							const n = Number(e.target.value);
							if (Number.isFinite(n) && n >= 0 && n <= 100) update((s) => ({ ...s, focusBackground: n }));
						}}
					/>
				</span>
			</SettingRow>

			<SettingRow
				name="Make every checkbox a task note"
				desc="Turn every new checkbox into a task note when you move off its line. When off, checkboxes stay plain until you use the button at the end of the line, the Make this line a task note hotkey, or shift-click the checkbox."
			>
				<Toggle
					checked={settings.autoCreateTaskNotes}
					onChange={(v) =>
						update((s) => ({ ...s, autoCreateTaskNotes: v }))
					}
				/>
			</SettingRow>

			<SettingRow
				name="Task notes folder"
				desc="Where new task notes are created. Reload Obsidian after changing it."
			>
				<input
					type="text"
					value={settings.taskNotesFolder}
					placeholder="Tasks"
					onChange={(e) => {
						const value = e.target.value;
						update((s) => ({ ...s, taskNotesFolder: value }));
					}}
				/>
			</SettingRow>

			<SettingRow
				name="Projects folder"
				desc="Notes in this folder (or with type: project) are projects. Reload Obsidian after changing it."
			>
				<input
					type="text"
					value={settings.projectsFolder}
					placeholder="Projects"
					onChange={(e) => {
						const value = e.target.value;
						update((s) => ({ ...s, projectsFolder: value }));
					}}
				/>
			</SettingRow>

			<SettingRow
				name="Sort tasks by status"
				desc="When a task's status changes, re-sort the run of tasks around it. A blank line ends a run, so lines below one stay put."
			>
				<Toggle
					checked={settings.sortTasksByStatus}
					onChange={(v) =>
						update((s) => ({ ...s, sortTasksByStatus: v }))
					}
				/>
			</SettingRow>

			<SettingRow
				name="Status order"
				desc="Characters in sort order. A space means open. Statuses not listed sort with open tasks."
			>
				<input
					type="text"
					value={settings.statusSortOrder}
					placeholder="x-p/! ?>vs+"
					onChange={(e) => {
						const value = e.target.value;
						update((s) => ({ ...s, statusSortOrder: value }));
					}}
				/>
			</SettingRow>

			<h3>Variants</h3>
			<p className="setting-item-description">
				Configure each character that can appear inside [ ]. Each
				variant gets its own icon. Use a single character per
				variant — Obsidian's task renderer only recognizes
				single-character markers.
			</p>

			<div style={variantListStyle}>
				{settings.variants.map((variant, index) => (
					<VariantCard
						key={variant.id}
						variant={variant}
						index={index}
						total={settings.variants.length}
						// The empty (" ") variant must always exist: lock its
						// character and disable deletion.
						locked={variant.character === ""}
						onChange={(patch) => updateVariant(index, patch)}
						onMove={(dir) => moveVariant(index, dir)}
						onDelete={() => deleteVariant(index)}
					/>
				))}
			</div>

			<div style={variantActionsStyle}>
				<button className="mod-cta" onClick={addVariant}>
					Add variant
				</button>
				<button onClick={resetVariants}>
					Reset to defaults
				</button>
			</div>
		</div>
	);
}
