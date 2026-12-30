import { type ReactNode, useMemo, useState } from "react";
import { Icon } from "obsidian-ui-kit";
import {
	type FieldDef,
	type Filter,
	type ListQuery,
	fieldChoices,
	findField,
	isMultiOp,
	isoDay,
	opsFor,
	runQuery,
	splitValues,
} from "../../lists/listQuery";

export const HIERARCHY = "hierarchy";

export interface ListViewProps<T> {
	items: T[];
	fields: FieldDef<T>[];
	query: ListQuery;
	onQueryChange?: (next: ListQuery) => void;
	noteDate?: string | null;
	searchText: (item: T) => string;
	rowKey: (item: T) => string;
	renderRow: (item: T, depth: number, dim: boolean) => ReactNode;
	noun: [string, string];
	toolbar?: boolean;
	empty: ReactNode;
	actions?: ReactNode;
	parentOf?: (item: T) => T | null;
	compact?: boolean;
	pageSize?: number;
	collapsedByDefault?: (groupKey: string) => boolean;
}

const DATE_PRESETS = ["today", "tomorrow", "yesterday", "note date", "today + 7d", "today - 7d"];

function ValuePicker({
	value,
	choices,
	multi,
	onChange,
}: {
	value: string;
	choices: string[];
	multi: boolean;
	onChange: (v: string) => void;
}) {
	const picked = splitValues(value);
	const lower = new Set(picked.map((p) => p.toLowerCase()));
	if (!multi && picked.length <= 1) {
		const current = picked[0] ?? "";
		const known = choices.some((c) => c.toLowerCase() === current.toLowerCase());
		return (
			<select
				className="dropdown ccb-list-value"
				value={known ? choices.find((c) => c.toLowerCase() === current.toLowerCase()) : current}
				onChange={(e) => onChange(e.target.value)}
			>
				<option value="">Choose…</option>
				{!known && current && <option value={current}>{current}</option>}
				{choices.map((c) => (
					<option key={c} value={c}>
						{c}
					</option>
				))}
			</select>
		);
	}
	const rest = choices.filter((c) => !lower.has(c.toLowerCase()));
	return (
		<div className="ccb-list-multi">
			{picked.map((p) => (
				<span key={p} className="ccb-list-chip">
					{p}
					<span
						className="ccb-list-chip-x"
						aria-label={`Remove ${p}`}
						onClick={() => onChange(picked.filter((x) => x !== p).join(", "))}
					>
						<Icon name="x" />
					</span>
				</span>
			))}
			{rest.length > 0 && (
				<select
					className="dropdown ccb-list-multi-add"
					value=""
					onChange={(e) => {
						if (e.target.value) onChange([...picked, e.target.value].join(", "));
					}}
				>
					<option value="">{picked.length ? "Add…" : "Choose…"}</option>
					{rest.map((c) => (
						<option key={c} value={c}>
							{c}
						</option>
					))}
				</select>
			)}
		</div>
	);
}

function DateValue({ value, onChange }: { value: string; onChange: (v: string) => void }) {
	const v = value.trim().toLowerCase();
	const preset = DATE_PRESETS.includes(v);
	const isDay = /^\d{4}-\d{2}-\d{2}$/.test(v);
	const mode = preset ? v : isDay || v === "" ? "__date" : "__custom";
	return (
		<>
			<select
				className="dropdown ccb-list-value"
				value={mode}
				onChange={(e) => {
					const next = e.target.value;
					if (next === "__date") onChange(isDay ? value : isoDay(new Date()));
					else if (next === "__custom") onChange(value);
					else onChange(next);
				}}
			>
				{DATE_PRESETS.map((p) => (
					<option key={p} value={p}>
						{p[0].toUpperCase() + p.slice(1)}
					</option>
				))}
				<option value="__date">Pick a date</option>
				{mode === "__custom" && <option value="__custom">{value}</option>}
			</select>
			{mode === "__date" && (
				<input
					type="date"
					className="ccb-list-date"
					value={isDay ? v : ""}
					onChange={(e) => onChange(e.target.value)}
				/>
			)}
		</>
	);
}

function FilterRow<T>({
	filter,
	fields,
	items,
	onChange,
	onRemove,
}: {
	filter: Filter;
	fields: FieldDef<T>[];
	items: T[];
	onChange: (f: Filter) => void;
	onRemove: () => void;
}) {
	const def = findField(fields, filter.field) ?? fields[0];
	const ops = opsFor(def.type);
	const needsValue = !filter.op.endsWith("empty");
	const choices = useMemo(() => fieldChoices(def, items), [def, items]);
	const multi = isMultiOp(filter.op);
	return (
		<div className="ccb-list-filter">
			<select
				className="dropdown"
				value={def.key}
				onChange={(e) => {
					const next = findField(fields, e.target.value) ?? def;
					const nextOps = opsFor(next.type);
					onChange({
						field: next.key,
						op: nextOps.includes(filter.op) ? filter.op : nextOps[0],
						value: "",
					});
				}}
			>
				{fields.map((f) => (
					<option key={f.key} value={f.key}>
						{f.label}
					</option>
				))}
			</select>
			<select
				className="dropdown"
				value={filter.op}
				onChange={(e) => {
					const op = e.target.value as Filter["op"];
					const value =
						choices && !isMultiOp(op) ? (splitValues(filter.value)[0] ?? "") : filter.value;
					onChange({ ...filter, op, value });
				}}
			>
				{ops.map((o) => (
					<option key={o} value={o}>
						{o}
					</option>
				))}
			</select>
			{needsValue &&
				(def.type === "date" ? (
					<DateValue value={filter.value} onChange={(value) => onChange({ ...filter, value })} />
				) : def.type === "number" ? (
					<input
						type="number"
						className="ccb-list-value"
						value={filter.value}
						onChange={(e) => onChange({ ...filter, value: e.target.value })}
					/>
				) : choices ? (
					<ValuePicker
						value={filter.value}
						choices={choices}
						multi={multi}
						onChange={(value) => onChange({ ...filter, value })}
					/>
				) : (
					<input
						type="text"
						className="ccb-list-value"
						value={filter.value}
						placeholder="Text"
						onChange={(e) => onChange({ ...filter, value: e.target.value })}
					/>
				))}
			<span className="clickable-icon ccb-list-filter-remove" onClick={onRemove}>
				<Icon name="x" />
			</span>
		</div>
	);
}

function Toolbar<T>({
	fields,
	items,
	query,
	onChange,
	count,
	noun,
	hierarchy,
	actions,
}: {
	fields: FieldDef<T>[];
	items: T[];
	query: ListQuery;
	onChange: (q: ListQuery) => void;
	count: number;
	noun: [string, string];
	hierarchy: boolean;
	actions?: ReactNode;
}) {
	const [open, setOpen] = useState(false);
	const sortable = fields.filter((f) => f.sortable !== false);
	const groupable = fields.filter((f) => f.groupable !== false);
	const primary = query.sort[0];
	const setFilters = (filters: Filter[]) => onChange({ ...query, filters });
	const addFilter = () => {
		const f = fields.find((x) => x.key === "status") ?? fields[0];
		const ops = opsFor(f.type);
		setFilters([...query.filters, { field: f.key, op: ops[0], value: "" }]);
	};
	return (
		<div className="ccb-list-toolbar">
			<div className="ccb-list-toolbar-row">
				<div className="ccb-list-search">
					<Icon name="search" />
					<input
						type="search"
						value={query.search}
						placeholder={`Search ${noun[1]}`}
						onChange={(e) => onChange({ ...query, search: e.target.value })}
					/>
				</div>
				<button
					className={"ccb-list-btn" + (open ? " is-active" : "")}
					aria-expanded={open}
					onClick={() => setOpen(!open)}
				>
					<Icon name="sliders-horizontal" />
					Filter
					{query.filters.length > 0 && (
						<span className="ccb-list-badge">{query.filters.length}</span>
					)}
					<Icon name="chevron-down" className={"ccb-list-btn-chevron" + (open ? " is-open" : "")} />
				</button>
				<span className="ccb-list-count">
					{count} {count === 1 ? noun[0] : noun[1]}
				</span>
				{actions}
			</div>
			{open && (
				<div className="ccb-list-panel">
					<div className="ccb-list-panel-label">Filters</div>
					{query.filters.map((f, i) => (
						<FilterRow
							key={i}
							filter={f}
							fields={fields}
							items={items}
							onChange={(next) =>
								setFilters(query.filters.map((x, j) => (j === i ? next : x)))
							}
							onRemove={() => setFilters(query.filters.filter((_, j) => j !== i))}
						/>
					))}
					<div className="ccb-list-add-filter" onClick={addFilter}>
						<Icon name="plus" />
						Add filter
					</div>
					<div className="ccb-list-panel-row">
						<label className="ccb-list-control">
							<Icon name="arrow-up-down" />
							<select
								className="dropdown"
								value={primary?.field ?? ""}
								onChange={(e) =>
									onChange({
										...query,
										sort: e.target.value
											? [
													{ field: e.target.value, desc: primary?.desc ?? false },
													...query.sort.slice(1),
												]
											: [],
									})
								}
							>
								<option value="">No sort</option>
								{sortable.map((f) => (
									<option key={f.key} value={f.key}>
										{f.label}
									</option>
								))}
							</select>
							{primary && (
								<span
									className="clickable-icon ccb-list-dir"
									aria-label={primary.desc ? "Descending" : "Ascending"}
									onClick={() =>
										onChange({
											...query,
											sort: [{ ...primary, desc: !primary.desc }, ...query.sort.slice(1)],
										})
									}
								>
									<Icon
										name={primary.desc ? "arrow-down-wide-narrow" : "arrow-up-narrow-wide"}
									/>
								</span>
							)}
						</label>
						<label className="ccb-list-control">
							<Icon name="layers" />
							<select
								className="dropdown"
								value={query.group ?? ""}
								onChange={(e) => onChange({ ...query, group: e.target.value || null })}
							>
								<option value="">No grouping</option>
								{hierarchy && <option value={HIERARCHY}>Hierarchy</option>}
								{groupable.map((f) => (
									<option key={f.key} value={f.key}>
										{f.label}
									</option>
								))}
							</select>
						</label>
					</div>
				</div>
			)}
		</div>
	);
}

function Rows<T>({
	items,
	rowKey,
	renderRow,
	pageSize,
}: {
	items: T[];
	rowKey: (item: T) => string;
	renderRow: (item: T, depth: number, dim: boolean) => ReactNode;
	pageSize: number;
}) {
	const [shown, setShown] = useState(pageSize);
	return (
		<>
			{items.slice(0, shown).map((item) => (
				<div key={rowKey(item)} className="ccb-list-row-wrap">
					{renderRow(item, 0, false)}
				</div>
			))}
			{items.length > shown && (
				<div className="ccb-more" onClick={() => setShown(items.length)}>
					Show {items.length - shown} more
				</div>
			)}
		</>
	);
}

function TreeRows<T>({
	matched,
	all,
	parentOf,
	rowKey,
	renderRow,
	sortIndex,
}: {
	matched: T[];
	all: T[];
	parentOf: (item: T) => T | null;
	rowKey: (item: T) => string;
	renderRow: (item: T, depth: number, dim: boolean) => ReactNode;
	sortIndex: Map<T, number>;
}) {
	const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
	const include = new Set<T>(matched);
	const hits = new Set<T>(matched);
	for (const item of matched) {
		const seen = new Set<T>([item]);
		let p = parentOf(item);
		while (p && !seen.has(p)) {
			include.add(p);
			seen.add(p);
			p = parentOf(p);
		}
	}
	const children = new Map<T | null, T[]>();
	for (const item of all) {
		if (!include.has(item)) continue;
		let p = parentOf(item);
		if (p && !include.has(p)) p = null;
		if (!children.has(p)) children.set(p, []);
		children.get(p)!.push(item);
	}
	const order = (list: T[]) =>
		list.slice().sort((a, b) => (sortIndex.get(a) ?? 1e9) - (sortIndex.get(b) ?? 1e9));
	const out: ReactNode[] = [];
	const walk = (parent: T | null, depth: number, trail: Set<T>) => {
		for (const item of order(children.get(parent) ?? [])) {
			if (trail.has(item)) continue;
			const key = rowKey(item);
			const kids = (children.get(item) ?? []).filter((k) => !trail.has(k));
			const isCollapsed = collapsed.has(key);
			out.push(
				<div key={key} className="ccb-list-row-wrap ccb-list-tree-row" style={{ paddingLeft: `${depth * 20}px` }}>
					<span
						className={
							"ccb-tree-toggle" +
							(kids.length ? "" : " is-leaf") +
							(isCollapsed ? " is-collapsed" : "")
						}
						onClick={() =>
							setCollapsed((prev) => {
								const next = new Set(prev);
								if (next.has(key)) next.delete(key);
								else next.add(key);
								return next;
							})
						}
					>
						{kids.length > 0 && <Icon name="chevron-down" />}
					</span>
					{renderRow(item, depth, !hits.has(item))}
				</div>,
			);
			if (!isCollapsed) walk(item, depth + 1, new Set(trail).add(item));
		}
	};
	walk(null, 0, new Set());
	return <>{out}</>;
}

export function ListView<T>(props: ListViewProps<T>) {
	const {
		items,
		fields,
		query,
		onQueryChange,
		noteDate = null,
		searchText,
		rowKey,
		renderRow,
		noun,
		toolbar = true,
		empty,
		actions,
		parentOf,
		compact = false,
		pageSize = 100,
		collapsedByDefault,
	} = props;
	const [toggled, setToggled] = useState<Set<string>>(new Set());
	const tree = query.group === HIERARCHY && parentOf != null;
	const effective = tree ? { ...query, group: null } : query;
	const result = useMemo(
		() =>
			runQuery(items, fields, effective, { today: isoDay(new Date()), noteDate }, searchText),
		[items, fields, effective, noteDate, searchText],
	);
	const sortIndex = useMemo(() => {
		if (!tree) return new Map<T, number>();
		const all = runQuery(
			items,
			fields,
			{ ...effective, filters: [], search: "", limit: null },
			{ today: isoDay(new Date()), noteDate },
			searchText,
		).matched;
		return new Map(all.map((x, i) => [x, i]));
	}, [tree, items, fields, effective, noteDate, searchText]);
	const isCollapsed = (key: string) =>
		(collapsedByDefault?.(key) ?? false) !== toggled.has(key);
	const flip = (key: string) =>
		setToggled((prev) => {
			const next = new Set(prev);
			if (next.has(key)) next.delete(key);
			else next.add(key);
			return next;
		});

	return (
		<div className={"ccb-list" + (compact ? " is-compact" : "")}>
			{toolbar && onQueryChange && (
				<Toolbar
					fields={fields}
					items={items}
					query={query}
					onChange={onQueryChange}
					count={result.total}
					noun={noun}
					hierarchy={parentOf != null}
					actions={actions}
				/>
			)}
			{result.matched.length === 0 ? (
				<div className="ccb-task-empty ccb-list-empty">{empty}</div>
			) : tree ? (
				<TreeRows
					matched={result.matched}
					all={items}
					parentOf={parentOf!}
					rowKey={rowKey}
					renderRow={renderRow}
					sortIndex={sortIndex}
				/>
			) : effective.group ? (
				result.groups.map((g) => {
					const collapsed = isCollapsed(g.key);
					return (
						<div key={g.key || "__none"} className="ccb-list-group">
							<div
								className={"ccb-list-group-head" + (collapsed ? " is-collapsed" : "")}
								onClick={() => flip(g.key)}
							>
								<Icon name="chevron-down" className="ccb-project-chevron" />
								<span className="ccb-list-group-name">{g.label}</span>
								<span className="ccb-list-group-count">{g.items.length}</span>
							</div>
							{!collapsed && (
								<Rows items={g.items} rowKey={rowKey} renderRow={renderRow} pageSize={pageSize} />
							)}
						</div>
					);
				})
			) : (
				<Rows items={result.matched} rowKey={rowKey} renderRow={renderRow} pageSize={pageSize} />
			)}
		</div>
	);
}
