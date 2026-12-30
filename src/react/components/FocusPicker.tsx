import { FOCUS_LEVELS, type FocusLevel } from "../../tasks/focus";
import { Icon } from "./Props";

export function FocusPicker({
	value,
	onChange,
}: {
	value: FocusLevel;
	onChange: (level: FocusLevel) => void;
}) {
	return (
		<span className="ccb-focus-picker" role="radiogroup" aria-label="Focus">
			{FOCUS_LEVELS.map((f) => (
				<button
					key={f.level}
					type="button"
					role="radio"
					aria-checked={value === f.level}
					title={f.hint}
					className={"ccb-focus-option" + (value === f.level ? " is-selected" : "")}
					onClick={() => onChange(f.level)}
				>
					<Icon name={f.icon} />
					{f.label}
				</button>
			))}
		</span>
	);
}
