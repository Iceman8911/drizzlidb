import type { IdbStorageAdapter } from "../storage-adapter";

const liveConnections = new Map<string, Set<IdbStorageAdapter>>();

export const IdbDatabaseConnectionRegistry = {
	add(adapter: IdbStorageAdapter): void {
		const name = adapter.name;

		const existing = liveConnections.get(name) ?? new Set();

		existing.add(adapter);

		liveConnections.set(name, existing);
	},
	all(name: string): ReadonlyArray<IdbStorageAdapter> {
		return [...(liveConnections.get(name) ?? [])];
	},
	hasLive(name: string): boolean {
		return liveConnections.has(name);
	},
	remove(adapter: IdbStorageAdapter): void {
		const name = adapter.name;

		const existing = liveConnections.get(name);

		if (existing) {
			existing.delete(adapter);

			if (existing.size === 0) {
				liveConnections.delete(name);
			}
		}
	},
} as const;
