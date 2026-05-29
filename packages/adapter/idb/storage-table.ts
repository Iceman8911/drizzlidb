/** biome-ignore-all lint/suspicious/noExplicitAny: <Generics> */

import { DrizzlidbError, DrizzlidbErrorCodeEnum } from "@repo/error";
import type { GenericObject } from "../../core/src/shared/types/util";
import { isNotUndefined } from "../../core/src/shared/util";
import type {
	StorageKeyRange,
	StorageRecord,
	StorageScanOptions,
	StorageTable,
} from "../base/base";
import type { AdapterValueDirectlyIndexable } from "../shared/types/adapter";
import {
	IdbDomExceptionEnum,
	normalizeDomException,
} from "./shared/dom-exception";
import { catchAndRethrowSynchronousErrors } from "./shared/error";
import { getAllKeysOrValues, scanUsingCursor } from "./shared/iteration";
import { resolveStorageKeyRangeToIdbRange } from "./shared/key-range";
import { promisifyIdbRequest } from "./shared/promisify";
import { IdbStorageIndex } from "./storage-index";

const { ConstraintViolation, ReadOnlyError } = DrizzlidbErrorCodeEnum;

export class IdbStorageTable<T extends GenericObject = GenericObject>
	implements StorageTable<T>
{
	readonly name: string;

	#objectStore: IDBObjectStore;

	constructor(objectStore: IDBObjectStore) {
		this.name = objectStore.name;
		this.#objectStore = objectStore;
	}

	async add(
		value: T,
		key?: AdapterValueDirectlyIndexable,
	): Promise<AdapterValueDirectlyIndexable> {
		return catchAndRethrowSynchronousErrors(
			async () => {
				const addRequest = this.#objectStore.add(
					value,
					isNotUndefined(key) ? (key as IDBValidKey) : key,
				) as IDBRequest<AdapterValueDirectlyIndexable>;

				return promisifyIdbRequest(addRequest, (err) => {
					switch (err?.name) {
						case "ConstraintError":
							return new DrizzlidbError({
								code: ConstraintViolation,
								details: {
									constraint: "Row exists",
									key,
								},
								message:
									"Cannot replace pre-existing row. Use `.put()` instead",
								options: { cause: err },
							});
						case "DataError":
							return new DrizzlidbError({
								code: ConstraintViolation,
								details: {
									constraint: "Bad key",
									key,
								},
								message: key
									? "Key was required but not supplied"
									: "Invalid key was supplied",
								options: { cause: err },
							});
					}
				});
			},
			(e) => {
				if (
					e instanceof DOMException &&
					normalizeDomException(e).name === IdbDomExceptionEnum.ReadOnlyError
				) {
					return new DrizzlidbError({
						code: ReadOnlyError,
						details: { key, operation: "add", table: this.name, value },
						message: this.#getReadOnlyErrorMessage("Additions"),
						options: { cause: e },
					});
				}
			},
		);
	}

	async clear(): Promise<void> {
		return catchAndRethrowSynchronousErrors(
			async () => {
				await promisifyIdbRequest(this.#objectStore.clear());
			},
			(e) => {
				if (
					e instanceof DOMException &&
					normalizeDomException(e).name === IdbDomExceptionEnum.ReadOnlyError
				) {
					return new DrizzlidbError({
						code: ReadOnlyError,
						details: { operation: "clear", table: this.name },
						message: this.#getReadOnlyErrorMessage("Full table clears"),
						options: { cause: e },
					});
				}
			},
		);
	}

	async count(range?: StorageKeyRange): Promise<number> {
		return catchAndRethrowSynchronousErrors(() =>
			promisifyIdbRequest(
				this.#objectStore.count(resolveStorageKeyRangeToIdbRange(range)),
			),
		);
	}

	async delete(key: AdapterValueDirectlyIndexable): Promise<void> {
		return catchAndRethrowSynchronousErrors(
			async () => {
				await promisifyIdbRequest(this.#objectStore.delete(key as IDBValidKey));
			},
			(e) => {
				if (e instanceof DOMException && e.name === "ReadOnlyError") {
					return new DrizzlidbError({
						code: ReadOnlyError,
						details: { key, operation: "delete", table: this.name },
						message: this.#getReadOnlyErrorMessage("Deletions"),
						options: { cause: e },
					});
				}
			},
		);
	}

	async get(key: AdapterValueDirectlyIndexable): Promise<T | undefined> {
		return catchAndRethrowSynchronousErrors(() =>
			promisifyIdbRequest(this.#objectStore.get(key as IDBValidKey)),
		);
	}

	async getAll(options: StorageScanOptions = {}): Promise<ReadonlyArray<T>> {
		return getAllKeysOrValues({
			mode: "value",
			options,
			scanner: (opts) => this.scan(opts),
			storeLike: this.#objectStore,
		});
	}

	async getAllKeys(
		options: StorageScanOptions = {},
	): Promise<ReadonlyArray<AdapterValueDirectlyIndexable>> {
		return getAllKeysOrValues({
			mode: "key",
			options,
			scanner: (opts) => this.scan(opts),
			storeLike: this.#objectStore,
		});
	}

	async deleteRange(range?: StorageKeyRange): Promise<void> {
		return catchAndRethrowSynchronousErrors(
			async () => {
				const query = resolveStorageKeyRangeToIdbRange(range);

				if (!query) {
					await promisifyIdbRequest(this.#objectStore.clear());
					return;
				}

				await promisifyIdbRequest(this.#objectStore.delete(query));
			},
			(e) => {
				if (
					e instanceof DOMException &&
					normalizeDomException(e).name === IdbDomExceptionEnum.ReadOnlyError
				) {
					const details = range
						? { key: range, operation: "delete" as const, table: this.name }
						: { operation: "clear" as const, table: this.name };

					return new DrizzlidbError({
						code: ReadOnlyError,
						details,
						message: this.#getReadOnlyErrorMessage("Deletions"),
						options: { cause: e },
					});
				}
			},
		);
	}

	async has(key: AdapterValueDirectlyIndexable): Promise<boolean> {
		return catchAndRethrowSynchronousErrors(async () => {
			const count = await promisifyIdbRequest(
				this.#objectStore.count(key as IDBValidKey),
			);

			return !!count;
		});
	}

	index<TIndex extends GenericObject = T>(
		name: string,
	): IdbStorageIndex<TIndex> {
		return new IdbStorageIndex(this.#objectStore.index(name));
	}

	async put(
		value: T,
		key?: AdapterValueDirectlyIndexable,
	): Promise<AdapterValueDirectlyIndexable> {
		return catchAndRethrowSynchronousErrors(
			async () => {
				const putReq = this.#objectStore.put(
					value,
					isNotUndefined(key) ? (key as IDBValidKey) : key,
				) as IDBRequest<AdapterValueDirectlyIndexable>;

				return promisifyIdbRequest(putReq);
			},
			(e) => {
				if (
					e instanceof DOMException &&
					normalizeDomException(e).name === IdbDomExceptionEnum.ReadOnlyError
				) {
					return new DrizzlidbError({
						code: ReadOnlyError,
						details: { key, operation: "put", table: this.name, value },
						message: this.#getReadOnlyErrorMessage("Puts"),
						options: { cause: e },
					});
				}
			},
		);
	}

	async *scan(
		options: StorageScanOptions = {},
	): AsyncGenerator<StorageRecord<T>> {
		for await (const record of scanUsingCursor<T>(this.#objectStore, options)) {
			yield record;
		}
	}

	#getReadOnlyErrorMessage(operations: string): string {
		return `${operations} are restricted to "readwrite" transactions`;
	}
}
