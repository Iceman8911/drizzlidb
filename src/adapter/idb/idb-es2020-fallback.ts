import { LIBRARY_NAME } from "@/shared/constants";
import { createAdapterError } from "@/shared/error";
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

// In-flight version probes per database name, so concurrent opens share one probe instead of racing each other
const probeCache = new Map<string, Promise<number>>();

const doProbe = (idb: IDBFactory, dbName: string): Promise<number> =>
	new Promise<number>((resolve, reject) => {
		const req = idb.open(dbName);

		req.onupgradeneeded = () => {
			// If this runs, the databse did not previously exist, so the version is 0
			const db = req.result;
			db.close();

			// Since the db didn't exist, delete it
			const delReq = idb.deleteDatabase(dbName);

			delReq.onsuccess = delReq.onerror = delReq.onblocked = () => {};

			resolve(0);
		};

		req.onsuccess = () => {
			const db = req.result;
			const version = db.version;

			db.close();

			return resolve(version);
		};

		req.onerror = () => reject(toAdapterError(req.error));
	});

const getDbVersion = async (
	idb: IDBFactory,
	dbName: string,
): Promise<number> => {
	const key = dbName;
	const cached = probeCache.get(key);

	if (cached) return cached;
	const probe = doProbe(idb, dbName);

	probeCache.set(key, probe);

	// Drop the entry once settled so the cache only holds in-flight probes.
	probe.finally(() => probeCache.delete(key));

	return probe;
};

const deleteDb = (idb: IDBFactory, dbName: string): Promise<void> =>
	new Promise<void>((resolve, reject) => {
		const req = idb.deleteDatabase(dbName);

		req.onsuccess = () => resolve();

		req.onerror = () => reject(toAdapterError(req.error));

		req.onblocked = () =>
			reject(createAdapterError(`Database deletion blocked for '${dbName}'`));
	});

export const IDB_ES2020_FALLBACK = {
	deleteDb,
	forgetDb,
	getDbList,
	getDbVersion,
	rememberDb,
} as const;
