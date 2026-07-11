import type { IdbStorageAdapter } from "../storage-adapter";

export const openedDatabases = new Map<
	string,
	| { db: IdbStorageAdapter; state: "opened" | "closed" }
	| { state: "pending"; promise?: Promise<IdbStorageAdapter> }
>();
