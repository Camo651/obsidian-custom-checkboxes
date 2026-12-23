import { createContext, useContext } from "react";
import type { App } from "obsidian";
import type { SettingsStore } from "../state/SettingsStore";
import type { CheckboxService } from "../state/CheckboxService";
import type { MenuService } from "../state/MenuService";
import type { TaskNoteService } from "../tasks/TaskNoteService";
import type { TaskPanelController } from "../tasks/TaskPanelController";
import type { CalendarEvents } from "../timeline/events";

/**
 * Bag of services that the React tree consumes.
 * The plugin instantiates these once and threads them through `<Providers>`.
 */
export interface AppServices {
	app: App;
	settings: SettingsStore;
	checkbox: CheckboxService;
	menu: MenuService;
	tasks: TaskNoteService;
	taskPanel: TaskPanelController;
	calendar: CalendarEvents;
}

const ServicesContext = createContext<AppServices | null>(null);

export function useServices(): AppServices {
	const services = useContext(ServicesContext);
	if (!services) {
		throw new Error(
			"useServices must be used inside <Providers>",
		);
	}
	return services;
}

export const useApp = () => useServices().app;
export const useSettingsStore = () => useServices().settings;
export const useCheckboxService = () => useServices().checkbox;
export const useMenuService = () => useServices().menu;
export const useTaskNotes = () => useServices().tasks;
export const useTaskPanel = () => useServices().taskPanel;
export { ServicesContext };
