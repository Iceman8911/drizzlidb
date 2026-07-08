/** biome-ignore-all lint/suspicious/noExplicitAny: <Generics> */

import { DrizzlidbError } from "@repo/error";
import { ColumnTypeEnum } from "@repo/shared/column";
import type {
	StorageKeyPath,
	StorageSchema,
	StorageSchemaColumnType,
	StorageSchemaCreateIndexArg,
	StorageSchemaCreateTableArg,
	StorageSchemaDeleteIndexArg,
	StorageSchemaDeleteTableArg,
	StorageSchemaGetTableArg,
	StorageSchemaHasIndexArg,
	StorageSchemaIndexLikeOptions,
	StorageSchemaListIndexesArg,
	StorageSchemaListTablesArg,
	StorageTransaction,
} from "../base/base";
import { catchAndRethrowSynchronousErrors } from "../shared/error";
import {
	COLUMN_TYPES_WHOSE_INDEXES_SHOULD_BE_REDIRECTED,
	KEY_PATH_REDIRECT_PREFIX,
} from "./normalization/constants";
import { redirectKeyPath } from "./normalization/redirect";
import type { IdbStorageConfig } from "./shared/config";
import { IdbStorageTransaction } from "./storage-transaction";

const getRedirectedSingleKeyPath = (
	singleKeyPath: string,
	type: StorageSchemaColumnType,
) => {
	switch (type.column) {
		case ColumnTypeEnum.Bigint:
		case ColumnTypeEnum.Boolean:
			return redirectKeyPath(singleKeyPath);

		case ColumnTypeEnum.Array:
		case ColumnTypeEnum.Json:
		case ColumnTypeEnum.Custom:
			if (
				type.nested.some((type) =>
					COLUMN_TYPES_WHOSE_INDEXES_SHOULD_BE_REDIRECTED.has(type),
				)
			)
				return redirectKeyPath(singleKeyPath);

			return singleKeyPath;
		case ColumnTypeEnum.Bytes:
		case ColumnTypeEnum.Blob:
		case ColumnTypeEnum.Date:
		case ColumnTypeEnum.Number:
		case ColumnTypeEnum.Serial:
		case ColumnTypeEnum.String:
			return singleKeyPath;
		default:
			throw DrizzlidbError.fromNever(type);
	}
};

const normalizeKeyPath = ([
	{ keyPath, type },
	...rest
]: StorageSchemaIndexLikeOptions): StorageKeyPath => {
	return [
		getRedirectedSingleKeyPath(keyPath, type),
		...rest.map(({ keyPath, type }) =>
			getRedirectedSingleKeyPath(keyPath, type),
		),
	];
};

/** Simply returns the raw key path */
const extractKeyPath = ([
	{ keyPath },
	...rest
]: StorageSchemaIndexLikeOptions): StorageKeyPath => {
	return [keyPath, ...rest.map(({ keyPath }) => keyPath)];
};

const getSingleOrCompositeKeyPath = ([keyPath, ...rest]: StorageKeyPath):
	| string
	| string[] => (rest.length ? [keyPath, ...rest] : keyPath);

/** This should only be used in context of db upgrades */
export class IdbStorageSchema implements StorageSchema {
	/** Stores every keypath passed into `createIndex` and `createTable` that got redirected, namespaced by the table
	 *
	 * i.e. `foo.bar` -> `__meta__.idx.foo.bar` will store `foo.bar`. [`foo.bar`, `notRedirected`] -> [`__meta__.idx.foo.bar`, `notRedirected`] will store only `foo.bar`
	 */
	readonly redirectableColumnPaths = new Map<string, Set<string>>();

	readonly #config: IdbStorageConfig;
	readonly #db: IDBDatabase;

	constructor(db: IDBDatabase, config: IdbStorageConfig) {
		this.#config = config;
		this.#db = db;

		// populate it from the existing object store and index names
		for (const tableName of db.objectStoreNames) {
			const store = db
				.transaction(tableName, "readonly")
				.objectStore(tableName);
			const redirected = new Set<string>();
			const { length: prefixLength } = KEY_PATH_REDIRECT_PREFIX;

			for (let i = 0; i < store.indexNames.length; i++) {
				// biome-ignore lint/style/noNonNullAssertion: bounded by length
				const idx = store.index(store.indexNames[i]!);
				const kp = idx.keyPath;

				if (typeof kp === "string" && kp.startsWith(KEY_PATH_REDIRECT_PREFIX)) {
					redirected.add(kp.slice(prefixLength));
				} else if (Array.isArray(kp)) {
					for (const segment of kp) {
						if (
							typeof segment === "string" &&
							segment.startsWith(KEY_PATH_REDIRECT_PREFIX)
						) {
							redirected.add(segment.slice(prefixLength));
						}
					}
				}
			}

			// Also check the store's own keyPath (for redirected primary keys)
			const storeKp = store.keyPath;
			if (
				typeof storeKp === "string" &&
				storeKp.startsWith(KEY_PATH_REDIRECT_PREFIX)
			) {
				redirected.add(storeKp.slice(prefixLength));
			}

			this.redirectableColumnPaths.set(tableName, redirected);
		}
	}

	async createIndex({
		name,
		table,
		options,
		trx,
	}: StorageSchemaCreateIndexArg<StorageTransaction>): Promise<void> {
		const { pathData } = options;

		const normalizedKeyPath = normalizeKeyPath(pathData);

		this.#storePaths(normalizedKeyPath, extractKeyPath(pathData), table);

		if (await this.hasIndex({ name, table, trx })) return;

		// NOTE: As of May 2026, composite + multientry index combos are disallowed (this has been an issue since 2015 :D) and will throw
		return catchAndRethrowSynchronousErrors(async () => {
			(await this.#getObjectStore(table, trx)).createIndex(
				name,
				getSingleOrCompositeKeyPath(normalizedKeyPath),
				{
					multiEntry: options.multiEntry,
					unique: options.unique,
				},
			);
		});
	}

	async createTable({
		name,
		options,
		trx,
	}: StorageSchemaCreateTableArg<StorageTransaction>): Promise<void> {
		const { autoIncrement, pathData } = options;

		const normalizedKeyPath = normalizeKeyPath(pathData);

		this.#storePaths(normalizedKeyPath, extractKeyPath(pathData), name);

		if (await this.hasTable({ name })) return;

		return catchAndRethrowSynchronousErrors(async () => {
			this.#db.createObjectStore(name, {
				autoIncrement,
				keyPath: getSingleOrCompositeKeyPath(normalizedKeyPath),
			});

			await this.#getObjectStore(name, trx);
		});
	}

	async deleteIndex({
		name,
		table,
		trx,
	}: StorageSchemaDeleteIndexArg<StorageTransaction>): Promise<void> {
		return catchAndRethrowSynchronousErrors(async () => {
			(await this.#getObjectStore(table, trx)).deleteIndex(name);
		});
	}

	async deleteTable({
		name,
	}: StorageSchemaDeleteTableArg<StorageTransaction>): Promise<void> {
		return catchAndRethrowSynchronousErrors(() => {
			this.#db.deleteObjectStore(name);
		});
	}

	async hasTable({
		name,
	}: StorageSchemaGetTableArg<StorageTransaction>): Promise<boolean> {
		return this.#db.objectStoreNames.contains(name);
	}

	async hasIndex({
		name,
		table,
		trx,
	}: StorageSchemaHasIndexArg<StorageTransaction>): Promise<boolean> {
		return (await this.#getIndexNames(table, trx)).contains(name);
	}

	async listIndexes({
		table,
		trx,
	}: StorageSchemaListIndexesArg<StorageTransaction>): Promise<
		ReadonlyArray<string>
	> {
		return [...(await this.#getIndexNames(table, trx))];
	}

	async listTables(
		_: StorageSchemaListTablesArg<StorageTransaction>,
	): Promise<ReadonlyArray<string>> {
		return [...this.#db.objectStoreNames];
	}

	async #getObjectStore(
		table: string,
		trx?: StorageTransaction | IdbStorageTransaction | IDBTransaction,
	): Promise<IDBObjectStore> {
		return catchAndRethrowSynchronousErrors(() => {
			const resolvedTrx =
				(trx instanceof IdbStorageTransaction
					? trx.trx
					: (trx as IDBTransaction | undefined)) ??
				this.#db.transaction(table, "readwrite", this.#config);

			return resolvedTrx.objectStore(table);
		});
	}

	async #getIndexNames(
		table: string,
		wrappedTrx?: StorageTransaction | IdbStorageTransaction,
	): Promise<DOMStringList> {
		return catchAndRethrowSynchronousErrors(
			async () => (await this.#getObjectStore(table, wrappedTrx)).indexNames,
		);
	}

	#storePaths(
		normalizedKeyPath: StorageKeyPath,
		originalKeyPath: StorageKeyPath,
		tableName: string,
	) {
		const { redirectableColumnPaths } = this;

		const existing = redirectableColumnPaths.get(tableName) ?? new Set();

		if (
			typeof originalKeyPath === "string" &&
			normalizedKeyPath !== originalKeyPath
		) {
			existing.add(originalKeyPath);

			redirectableColumnPaths.set(tableName, existing);
		} else
			for (let i = 0; i < originalKeyPath.length; i++) {
				if (normalizedKeyPath[i] !== originalKeyPath[i]) {
					// biome-ignore lint/style/noNonNullAssertion: <bounded by loop>
					const path = originalKeyPath[i]!;

					existing.add(path);

					redirectableColumnPaths.set(tableName, existing);
				}
			}
	}
}
