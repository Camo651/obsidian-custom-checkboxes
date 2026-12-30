import type { ReactNode } from "react";
import { type MountedRoot, mountRoot } from "obsidian-ui-kit";
import { Providers } from "./Providers";
import type { AppServices } from "./contexts";

export type { MountedRoot };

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
	return mountRoot(container, <Providers services={services}>{children}</Providers>, sync);
}
