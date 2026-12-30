import type { ReactNode } from "react";
import { flushSync } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import { Providers } from "./Providers";
import type { AppServices } from "./contexts";

export interface MountedRoot {
	unmount(): void;
}

/**
 * Mount a React tree into `container`, wrapped in our standard providers.
 * Returns a handle so the caller can unmount when the host is disposed.
 */
export function mountReact(
	container: Element | DocumentFragment,
	services: AppServices,
	children: ReactNode,
	sync = false,
): MountedRoot {
	const root: Root = createRoot(container);
	const element = <Providers services={services}>{children}</Providers>;
	if (sync) flushSync(() => root.render(element));
	else root.render(element);
	return {
		unmount: () => root.unmount(),
	};
}
