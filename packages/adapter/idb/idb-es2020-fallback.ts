import { LIBRARY_NAME } from "@repo/shared/constants";
import { toAdapterError } from "../shared/error";

// Assumes browsers from 2020 have local storage cus the code is simpler and more performant for small data than pulling up idb

interface DbInfo {
	name: string;
	version: number;
}

const REGISTRY_KEY = `__${LIBRARY_NAME}_fallback_indexeddb_databases`;

const getDbList = async (): Promise<ReadonlyArray<DbInfo>> => {
	try {
		return JSON.parse(
			localStorage.getItem(REGISTRY_KEY) ?? "[]",
		) as ReadonlyArray<DbInfo>;
	} catch {
		return [];
	}
};

const rememberDb = async (db: DbInfo) => {
	const next = (await getDbList()).filter((x) => x.name !== db.name).concat(db);

	try {
		localStorage.setItem(REGISTRY_KEY, JSON.stringify(next));
	} catch (e) {
		throw toAdapterError(e);
	}
};

const forgetDb = async (name: string) => {
	const next = (await getDbList()).filter((x) => x.name !== name);

	try {
		localStorage.setItem(REGISTRY_KEY, JSON.stringify(next));
	} catch (e) {
		throw toAdapterError(e);
	}
};

const getDbVersion = async (idb: IDBFactory, dbName: string): Promise<number> =>
	new Promise<number>((resolve, reject) => {
		const req = idb.open(dbName);

		let exists = true;

		req.onupgradeneeded = () => {
			// If this fires with oldVersion === 0, DB did not exist before this open
			const db = req.result;
			exists = false;

			// Immediately delete to avoid leaving a created DB behind
			db.close();
			idb.deleteDatabase(dbName);
		};

		req.onsuccess = () => {
			const db = req.result;
			const version = db.version;

			db.close();

			return resolve(exists ? version : 0);
		};

		req.onerror = () => reject(toAdapterError(req.error));

		req.onblocked = () => reject(toAdapterError(req.error));
	});

export const IDB_ES2020_FALLBACK = {
	forgetDb,
	getDbList,
	getDbVersion,
	rememberDb,
} as const;
