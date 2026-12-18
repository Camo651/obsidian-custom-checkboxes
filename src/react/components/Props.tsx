import { type ReactNode, useEffect, useRef } from "react";
import { setIcon } from "obsidian";

export function Icon({ name, className }: { name: string; className?: string }) {
	const ref = useRef<HTMLSpanElement | null>(null);
	useEffect(() => {
		if (ref.current) setIcon(ref.current, name);
	}, [name]);
	return <span ref={ref} className={"ccb-icon " + (className ?? "")} />;
}

export function Prop({ label, icon, children }: { label: string; icon: string; children: ReactNode }) {
	return (
		<div className="ccb-project-prop">
			<div className="ccb-project-prop-label">
				<Icon name={icon} />
				<span>{label}</span>
			</div>
			<div className="ccb-project-prop-value">{children}</div>
		</div>
	);
}
