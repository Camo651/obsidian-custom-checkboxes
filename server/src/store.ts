import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";

/** A few values in one file each. Read every time, because two versions overlap for a moment during a deploy. */
export class Store {
	constructor(private dir: string) {
		mkdirSync(dir, { recursive: true });
	}
	get<T>(name: string): T | null {
		try {
			return JSON.parse(readFileSync(path.join(this.dir, `${name}.json`), "utf8")) as T;
		} catch {
			return null;
		}
	}
	set(name: string, value: unknown): void {
		const file = path.join(this.dir, `${name}.json`);
		const temp = `${file}.${process.pid}.tmp`;
		writeFileSync(temp, JSON.stringify(value), { mode: 0o600 });
		renameSync(temp, file);
	}
}
