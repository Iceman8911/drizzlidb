/** biome-ignore-all lint/suspicious/noExplicitAny: <Generics> */

import type { GenericObject } from "../../core/src/shared/types/util";
import type {
	StorageSchema,
	StorageSchemaCreateIndexArg,
	StorageSchemaCreateTableArg,
	StorageSchemaDeleteIndexArg,
	StorageSchemaDeleteTableArg,
	StorageSchemaGetTableArg,
	StorageSchemaHasIndexArg,
	StorageSchemaListIndexesArg,
	StorageSchemaListTablesArg,
	StorageTransaction,
} from "../base/base";
import type { IdbStorageConfig } from "./shared/config";
import {
	IdbDomExceptionEnum,
	normalizeDomException,
} from "./shared/dom-exception";
import { catchAndRethrowSynchronousErrors } from "./shared/error";
import { IdbStorageTable } from "./storage-table";
import { IdbStorageTransaction } from "./storage-transaction";

/** This should only be used in context of db upgrades */
export class IdbStorageSchema implements StorageSchema {
	readonly #config: IdbStorageConfig;
	readonly #db: IDBDatabase;

	constructor(db: IDBDatabase, config: IdbStorageConfig) {
		this.#config = config;
		this.#db = db;
	}

	async createIndex({
		name,
		keyPath,
		table,
		options,
		trx,
	}: StorageSchemaCreateIndexArg<StorageTransaction>): Promise<void> {
		return catchAndRethrowSynchronousErrors(async () => {
			(await this.#getObjectStore(table, trx)).createIndex(
				name,
				keyPath,
				options,
			);
		});
	}

	async createTable({
		name,
		options: { autoIncrement, keyPath } = {},
		trx,
	}: StorageSchemaCreateTableArg<StorageTransaction>): Promise<void> {
		return catchAndRethrowSynchronousErrors(async () => {
			this.#db.createObjectStore(name, {
				autoIncrement,
				keyPath: keyPath as string | string[] | undefined,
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

	async getTable<TValue extends GenericObject>({
		name,
		trx,
	}: StorageSchemaGetTableArg<StorageTransaction>): Promise<
		IdbStorageTable<TValue> | undefined
	> {
		try {
			return new IdbStorageTable<TValue>(await this.#getObjectStore(name, trx));
		} catch (e) {
			if (
				e instanceof DOMException &&
				normalizeDomException(e).name === IdbDomExceptionEnum.NotFoundError
			)
				return undefined;

			throw e;
		}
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
}
