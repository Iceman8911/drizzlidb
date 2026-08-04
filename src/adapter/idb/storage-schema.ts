/** biome-ignore-all lint/suspicious/noExplicitAny: <Generics> */

import type {
	StorageKeyPath,
	StorageSchema,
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
import type { IdbStorageConfig } from "./shared/config";
import { IdbStorageTransaction } from "./storage-transaction";

const getSingleOrCompositeKeyPath = ([keyPath, ...rest]: StorageKeyPath):
	| string
	| string[] => (rest.length ? [keyPath, ...rest] : keyPath);

/** This should only be used in context of db upgrades */
export class IdbStorageSchema implements StorageSchema {
	private readonly config_: IdbStorageConfig;
	private readonly db_: IDBDatabase;

	constructor(db: IDBDatabase, config: IdbStorageConfig) {
		this.config_ = config;
		this.db_ = db;
	}

	async createIndex({
		name,
		table,
		options,
		trx,
	}: StorageSchemaCreateIndexArg<StorageTransaction>): Promise<void> {
		const { pathData } = options;

		const keyPath = pathData;

		if (await this.hasIndex({ name, table, trx })) return;

		// NOTE: As of May 2026, composite + multientry index combos are disallowed (this has been an issue since 2015 :D) and will throw
		return catchAndRethrowSynchronousErrors(async () => {
			(await this.getObjectStore_(table, trx)).createIndex(
				name,
				getSingleOrCompositeKeyPath(keyPath),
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

		const keyPath = pathData;

		if (await this.hasTable({ name })) return;

		return catchAndRethrowSynchronousErrors(async () => {
			this.db_.createObjectStore(name, {
				autoIncrement,
				keyPath: getSingleOrCompositeKeyPath(keyPath),
			});

			await this.getObjectStore_(name, trx);
		});
	}

	async deleteIndex({
		name,
		table,
		trx,
	}: StorageSchemaDeleteIndexArg<StorageTransaction>): Promise<void> {
		if (!(await this.hasIndex({ name, table, trx }))) return;

		return catchAndRethrowSynchronousErrors(async () => {
			(await this.getObjectStore_(table, trx)).deleteIndex(name);
		});
	}

	async deleteTable({
		name,
	}: StorageSchemaDeleteTableArg<StorageTransaction>): Promise<void> {
		if (!(await this.hasTable({ name }))) return;

		return catchAndRethrowSynchronousErrors(() => {
			this.db_.deleteObjectStore(name);
		});
	}

	async hasTable({
		name,
	}: StorageSchemaGetTableArg<StorageTransaction>): Promise<boolean> {
		return this.db_.objectStoreNames.contains(name);
	}

	async hasIndex({
		name,
		table,
		trx,
	}: StorageSchemaHasIndexArg<StorageTransaction>): Promise<boolean> {
		return (await this.getIndexNames_(table, trx)).contains(name);
	}

	async listIndexes({
		table,
		trx,
	}: StorageSchemaListIndexesArg<StorageTransaction>): Promise<
		ReadonlyArray<string>
	> {
		return [...(await this.getIndexNames_(table, trx))];
	}

	async listTables(
		_: StorageSchemaListTablesArg<StorageTransaction>,
	): Promise<ReadonlyArray<string>> {
		return [...this.db_.objectStoreNames];
	}

	private async getObjectStore_(
		table: string,
		trx?: StorageTransaction | IdbStorageTransaction | IDBTransaction,
	): Promise<IDBObjectStore> {
		return catchAndRethrowSynchronousErrors(() => {
			const resolvedTrx =
				(trx instanceof IdbStorageTransaction
					? trx.trx
					: (trx as IDBTransaction | undefined)) ??
				this.db_.transaction(table, "readwrite", this.config_);

			return resolvedTrx.objectStore(table);
		});
	}

	private async getIndexNames_(
		table: string,
		wrappedTrx?: StorageTransaction | IdbStorageTransaction,
	): Promise<DOMStringList> {
		return catchAndRethrowSynchronousErrors(
			async () => (await this.getObjectStore_(table, wrappedTrx)).indexNames,
		);
	}
}
