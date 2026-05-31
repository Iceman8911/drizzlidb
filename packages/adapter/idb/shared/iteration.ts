/** biome-ignore-all lint/suspicious/noExplicitAny: <Generics> */

import { DrizzlidbError } from "@repo/error";
import type { GenericObject } from "../../../core/src/shared/types/util";
import { isNotUndefined } from "../../../core/src/shared/util";
import type { StorageRecord, StorageScanOptions } from "../../base/base";
import type { AdapterValueDirectlyIndexable } from "../../shared/types/adapter";
import { IdbDomExceptionEnum } from "./dom-exception";
import { resolveStorageKeyRangeToIdbRange } from "./key-range";
import { promisifyIdbRequest } from "./promisify";

export interface IdbQueryObjectParam {
	count?: number;
	direction?: "next" | "nextunique" | "prev" | "prevunique";
	query?: IDBValidKey | IDBKeyRange;
}

export const scanUsingCursor = async function* <T extends GenericObject>(
	storeOrIndex: IDBObjectStore | IDBIndex,
	{
		direction = "next",
		limit = Infinity,
		offset = 0,
		range,
		unique,
	}: StorageScanOptions,
): AsyncGenerator<StorageRecord<T>> {
	try {
		const query = resolveStorageKeyRangeToIdbRange(range);

		const cursorDirection: IDBCursorDirection = `${direction}${unique ? "unique" : ""}`;

		let cursor = await promisifyIdbRequest(
			storeOrIndex.openCursor(query, cursorDirection),
		);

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
				key: cursor.key as AdapterValueDirectlyIndexable,
				primaryKey: cursor.primaryKey as AdapterValueDirectlyIndexable,
				value: cursor.value,
			};

			yielded++;

			cursor.continue();

			cursor = await promisifyIdbRequest<IDBCursorWithValue | null>(
				cursor.request,
			);
		}
	} catch (e) {
		throw DrizzlidbError.toInternalErr(e);
	}
};

export const getAllKeysOrValues = async <T extends "key" | "value">({
	mode,
	options: { direction = "next", limit, offset = 0, range, unique },
	scanner,
	storeLike,
}: {
	storeLike: IDBObjectStore | IDBIndex;
	scanner: (options: StorageScanOptions) => AsyncIterable<StorageRecord<any>>;
	mode: T;
	options: StorageScanOptions;
}): Promise<T extends "key" ? AdapterValueDirectlyIndexable[] : any[]> => {
	if (limit === 0) return [];

	const query = resolveStorageKeyRangeToIdbRange(range);
	const count = isNotUndefined(limit) ? offset + limit : undefined;
	const isKeyMode = mode === "key";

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
			throw DrizzlidbError.toInternalErr(e);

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
				const res: any[] = [];

				for await (const scannedResult of scanner({
					direction,
					limit,
					offset,
					range,
					unique,
				})) {
					res.push(isKeyMode ? scannedResult.key : scannedResult.value);
				}

				return res;
			}
		})();
	}
};
