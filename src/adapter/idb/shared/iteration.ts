/** biome-ignore-all lint/suspicious/noExplicitAny: <Generics> */

import type {
	StorageRecord,
	StorageScanOptions,
	StorageTableRow,
} from "@/adapter/base";
import { isNotUndefined } from "@/shared/util";
import { toAdapterError } from "../../shared/error";
import type { AdapterValidKey } from "../../shared/types/adapter";
import { IdbDomExceptionEnum } from "./dom-exception";
import { resolveStorageKeyRangeToIdbRange } from "./key-range";
import { promisifyIdbRequest } from "./promisify";

export interface IdbQueryObjectParam {
	count?: number;
	direction?: "next" | "nextunique" | "prev" | "prevunique";
	query?: IDBValidKey | IDBKeyRange;
}

// TODO: Consider using a batched cursor
export const scanUsingCursor = async function* <
	T extends StorageTableRow,
	TKeysOnly extends boolean = false,
>(
	storeOrIndex: IDBObjectStore | IDBIndex,
	{
		direction = "next",
		keysOnly = false as TKeysOnly,
		limit = Infinity,
		offset = 0,
		range,
		unique,
	}: StorageScanOptions<TKeysOnly>,
): AsyncGenerator<StorageRecord<T, TKeysOnly>> {
	try {
		const query = resolveStorageKeyRangeToIdbRange(range);

		const cursorDirection: IDBCursorDirection = `${direction}${unique ? "unique" : ""}`;

		const cursorRequest = (
			keysOnly
				? storeOrIndex.openKeyCursor(query, cursorDirection)
				: storeOrIndex.openCursor(query, cursorDirection)
		) as IDBRequest<IDBCursor | null>;

		let cursor = await promisifyIdbRequest(cursorRequest);

		if (cursor && offset > 0) {
			cursor.advance(offset);

			const advancedCursor =
				await promisifyIdbRequest<IDBCursorWithValue | null>(cursor.request);

			if (!advancedCursor) return;

			cursor = advancedCursor;
		}

		let yielded = 0;

		while (cursor && yielded < limit) {
			yield {
				key: cursor.key as AdapterValidKey,
				primaryKey: cursor.primaryKey as AdapterValidKey,
				...(keysOnly
					? {}
					: {
							value: (cursor as IDBCursorWithValue).value,
						}),
			} as StorageRecord<T, TKeysOnly>;

			yielded++;

			cursor.continue();

			cursor = await promisifyIdbRequest<IDBCursor | null>(cursor.request);
		}
	} catch (e) {
		throw toAdapterError(e);
	}
};

// TODO: Maybe we can optimize this further with `getAllRecords()`?
export const getAllKeysOrValues = async <T extends "key" | "value">({
	mode,
	options: { direction = "next", limit, offset = 0, range, unique },
	scanner,
	storeLike,
}: {
	storeLike: IDBObjectStore | IDBIndex;
	scanner: (
		options: StorageScanOptions<boolean>,
	) => AsyncIterable<StorageRecord<any, boolean>>;
	mode: T;
	options: StorageScanOptions;
}): Promise<T extends "key" ? AdapterValidKey[] : any[]> => {
	if (limit === 0) return [];

	const query = resolveStorageKeyRangeToIdbRange(range);
	const count = isNotUndefined(limit) ? offset + limit : undefined;
	const isKeyMode = mode === "key";

	/**
	 * Collects results via the cursor-based scanner.
	 *
	 * Key mode collects `primaryKey` so index `getAllKeys` returns primary keys. `scanUsingCursor` maps `unique` onto `nextunique`/`prevunique` and handles `limit`/`offset`/`range`, so options are passed through as-is.
	 */
	const collectFromScanner = async () => {
		const res: any[] = [];

		for await (const scannedResult of scanner({
			direction,
			keysOnly: isKeyMode,
			limit,
			offset,
			range,
			unique,
		})) {
			res.push(isKeyMode ? scannedResult.primaryKey : scannedResult.value);
		}

		return res;
	};

	/**
	 * `unique` always uses a cursor scan since the fast paths cannot dedupe (on non-primary key / unique index lookups).
	 */
	if (unique && storeLike instanceof IDBIndex && !storeLike.unique) {
		return collectFromScanner();
	}

	// TODO: To prevent constant perf reductions in older engines that do not support the new syntax, after the forst probe, cache the result in-memory
	try {
		const options: IdbQueryObjectParam = {
			count,
			direction,
			query,
		};

		const result = await promisifyIdbRequest(
			/** https://developer.mozilla.org/en-US/docs/Web/API/IDBObjectStore/getAll#parameters.
			 *
			 * As of May 2026, only chromium supports this so for unsupported browsers, this will throw.
			 */
			// @ts-expect-error
			isKeyMode ? storeLike.getAllKeys(options) : storeLike.getAll(options),
		);

		return offset ? result.slice(offset) : result;
	} catch (e) {
		// The error wasn't from not supporting the new syntax, so rethrow it
		if (
			!(e instanceof DOMException) ||
			e.name !== IdbDomExceptionEnum.DataError
		)
			throw toAdapterError(e);

		return (async () => {
			// Fallback to the more widely supported interface for Firefox and safari
			if (direction === "next") {
				const result = await promisifyIdbRequest(
					isKeyMode
						? storeLike.getAllKeys(query, count)
						: storeLike.getAll(query, count),
				);

				return offset ? result.slice(offset) : result;
			} else {
				// Fallback to cursor iteration
				return collectFromScanner();
			}
		})();
	}
};
