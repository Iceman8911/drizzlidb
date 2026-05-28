import { LIBRARY_NAME } from "../shared/constants";
import { DrizzlidbError } from "../shared/error";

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

const rememberDb = (db: DbInfo): void => {
	const current = getDbList();
	const next = current.filter((x) => x.name !== db.name).concat(db);
	localStorage.setItem(REGISTRY_KEY, JSON.stringify(next));
};

const forgetDb = (name: string): void => {
	const next = getDbList().filter((x) => x.name !== name);
	localStorage.setItem(REGISTRY_KEY, JSON.stringify(next));
};

const getDbVersion = (idb: IDBFactory, dbName: string) =>
	new Promise<number>((res, rej) => {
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

			if (!exists) {
				res(0);
			} else {
				res(version);
			}
		};

		req.onerror = () => rej(DrizzlidbError.toErr(req.error));

		req.onblocked = () => rej(DrizzlidbError.toErr(req.error));
	});

export const IDB_ES2020_FALLBACK = {
	forgetDb,
	getDbList,
	getDbVersion,
	rememberDb,
} as const;
