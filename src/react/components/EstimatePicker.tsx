import { PresetPicker } from "obsidian-ui-kit";
import { ESTIMATE_PRESETS, formatEstimate, parseEstimate } from "../../tasks/estimate";

export function EstimatePicker(props: {
	value: number | null;
	placeholder: string;
	onChange: (hours: number | null) => void;
}) {
	return (
		<PresetPicker
			{...props}
			icon="timer"
			presets={ESTIMATE_PRESETS}
			format={formatEstimate}
			parse={parseEstimate}
			inputPlaceholder="Custom, e.g. 20m or 2.5h"
			hint={(text, hours) =>
				!text ? "Saved in hours" : hours != null ? `${hours} h` : "Try 20m, 1.5h or 1h 30m"
			}
		/>
	);
}
