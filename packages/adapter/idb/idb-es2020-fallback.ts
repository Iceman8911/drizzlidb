import { DrizzlidbError, DrizzlidbErrorCodeEnum } from "@repo/error";
import { LIBRARY_NAME } from "@repo/shared/constants";
import {
	IdbDomExceptionEnum,
	normalizeDomException,
} from "./shared/dom-exception";

// Assumes browsers from 2020 have local storage cus the code is simpler and more performant for small data than pulling up idb

interface DbInfo {
	name: string;
	version: number;
}

const REGISTRY_KEY = `__${LIBRARY_NAME}_fallback_indexeddb_databases`;

const convertError = (e: unknown) => {
	if (e instanceof DOMException) {
		const err = normalizeDomException(e);

		switch (err.name) {
			case IdbDomExceptionEnum.QuotaExceededError:
				return new DrizzlidbError({
					code: DrizzlidbErrorCodeEnum.QuotaExceeded,
					message: err.message,
				});
		}
	}

	return DrizzlidbError.toInternalErr(e);
};

const getDbList = (): ReadonlyArray<DbInfo> => {
	try {
		return JSON.parse(
			localStorage.getItem(REGISTRY_KEY) ?? "[]",
		) as ReadonlyArray<DbInfo>;
	} catch {
		return [];
	}
};

const rememberDb = (db: DbInfo): void => {
	const next = getDbList()
		.filter((x) => x.name !== db.name)
		.concat(db);

	try {
		localStorage.setItem(REGISTRY_KEY, JSON.stringify(next));
	} catch (e) {
		throw convertError(e);
	}
};

const forgetDb = (name: string): void => {
	const next = getDbList().filter((x) => x.name !== name);

	try {
		localStorage.setItem(REGISTRY_KEY, JSON.stringify(next));
	} catch (e) {
		throw convertError(e);
	}
};

const getDbVersion = (idb: IDBFactory, dbName: string): Promise<number> =>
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

		req.onerror = () => reject(DrizzlidbError.toInternalErr(req.error));

		req.onblocked = () => reject(DrizzlidbError.toInternalErr(req.error));
	});

export const IDB_ES2020_FALLBACK = {
	forgetDb,
	getDbList,
	getDbVersion,
	rememberDb,
} as const;
