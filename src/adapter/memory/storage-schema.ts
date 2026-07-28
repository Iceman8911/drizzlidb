import { DrizzlidbError, DrizzlidbErrorCodeEnum } from "@/error";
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
} from "../base/base";
import { catchAndRethrowSynchronousErrors } from "../shared/error";
import type { MemoryStore } from "./memory-store";
import type { MemoryStorageTransaction } from "./storage-transaction";

export class MemoryStorageSchema implements StorageSchema {
	readonly #store: MemoryStore;
	#inUpgrade = false;

	constructor(store: MemoryStore) {
		this.#store = store;
	}

	/** Called by the adapter to mark the schema as being in an upgrade context. */
	setInUpgrade(value: boolean): void {
		this.#inUpgrade = value;
	}

	#requireUpgradeOrReadwrite(trx?: MemoryStorageTransaction): void {
		if (this.#inUpgrade) return;
		if (!trx) {
			throw new DrizzlidbError({
				code: DrizzlidbErrorCodeEnum.TransactionError,
				message: "Schema modifications require an upgrade transaction",
			});
		}
		if (trx.mode !== "readwrite") {
			throw new DrizzlidbError({
				code: DrizzlidbErrorCodeEnum.TransactionError,
				message: "Schema modifications require a readwrite transaction",
			});
		}
	}

	async createIndex(arg: StorageSchemaCreateIndexArg): Promise<void> {
		return catchAndRethrowSynchronousErrors(() => {
			this.#requireUpgradeOrReadwrite(
				arg.trx as MemoryStorageTransaction | undefined,
			);
			if (!this.#store.hasTable(arg.table)) {
				throw new DrizzlidbError({
					code: DrizzlidbErrorCodeEnum.AdapterError,
					message: `Cannot create index on nonexistent table "${arg.table}"`,
				});
			}
			this.#store.createIndex(arg.table, {
				keyPath: arg.options.pathData,
				multiEntry: arg.options.multiEntry,
				name: arg.name,
				unique: arg.options.unique,
			});
		});
	}

	async createTable(arg: StorageSchemaCreateTableArg): Promise<void> {
		return catchAndRethrowSynchronousErrors(() => {
			this.#requireUpgradeOrReadwrite(
				arg.trx as MemoryStorageTransaction | undefined,
			);
			this.#store.createTable(
				arg.name,
				arg.options.pathData,
				!!arg.options.autoIncrement,
			);
		});
	}

	async deleteIndex(arg: StorageSchemaDeleteIndexArg): Promise<void> {
		return catchAndRethrowSynchronousErrors(() => {
			this.#requireUpgradeOrReadwrite(
				arg.trx as MemoryStorageTransaction | undefined,
			);
			this.#store.deleteIndex(arg.table, arg.name);
		});
	}

	async deleteTable(arg: StorageSchemaDeleteTableArg): Promise<void> {
		return catchAndRethrowSynchronousErrors(() => {
			this.#requireUpgradeOrReadwrite(
				arg.trx as MemoryStorageTransaction | undefined,
			);
			this.#store.deleteTable(arg.name);
		});
	}

	async hasIndex(arg: StorageSchemaHasIndexArg): Promise<boolean> {
		return catchAndRethrowSynchronousErrors(() =>
			this.#store.hasIndex(arg.table, arg.name),
		);
	}

	async hasTable(arg: StorageSchemaGetTableArg): Promise<boolean> {
		return catchAndRethrowSynchronousErrors(() =>
			this.#store.hasTable(arg.name),
		);
	}

	async listIndexes(
		arg: StorageSchemaListIndexesArg,
	): Promise<ReadonlyArray<string>> {
		return catchAndRethrowSynchronousErrors(() =>
			this.#store.listIndexes(arg.table),
		);
	}

	async listTables(
		_arg: StorageSchemaListTablesArg,
	): Promise<ReadonlyArray<string>> {
		return catchAndRethrowSynchronousErrors(() => this.#store.listTables());
	}
}
