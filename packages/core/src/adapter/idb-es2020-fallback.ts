import { LIBRARY_NAME } from "../shared/constants";

// Assumes browsers from 2020 have local storage cus the code is simpler and more performant for small data than pulling up idb

interface DbInfo {
	name: string;
	version: number;
}

const REGISTRY_KEY = `__${LIBRARY_NAME}_fallback_indexeddb_databases`;

const getDbList = (): DbInfo[] => {
	try {
		return JSON.parse(localStorage.getItem(REGISTRY_KEY) ?? "[]") as DbInfo[];
	} catch {
		return [];
	}
};

function rememberDb(db: DbInfo): void {
	const current = getDbList();
	const next = current.filter((x) => x.name !== db.name).concat(db);
	localStorage.setItem(REGISTRY_KEY, JSON.stringify(next));
}

function forgetDb(name: string): void {
	const next = getDbList().filter((x) => x.name !== name);
	localStorage.setItem(REGISTRY_KEY, JSON.stringify(next));
}

export const IDB_ES2020_FALLBACK = { forgetDb, getDbList, rememberDb } as const;
