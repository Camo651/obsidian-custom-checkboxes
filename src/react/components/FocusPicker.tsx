import { SegmentedPicker } from "obsidian-ui-kit";
import { FOCUS_LEVELS, type FocusLevel } from "../../tasks/focus";

const OPTIONS = FOCUS_LEVELS.map((f) => ({ value: f.level, label: f.label, icon: f.icon, hint: f.hint }));

export function FocusPicker(props: { value: FocusLevel; onChange: (level: FocusLevel) => void }) {
	return <SegmentedPicker label="Focus" options={OPTIONS} {...props} />;
}
