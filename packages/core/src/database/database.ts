import type { Promisable } from "type-fest";
import type {
	StorageAdapter,
	StorageDriver,
	StorageTransactionMode,
} from "../adapter/base";
import { BaseQueryBuilder } from "../query-builder/base";
import { DrizzlidbError, DrizzlidbErrorCodeEnum } from "../shared/error";
import type { Table } from "../table";
import { ColumnMetatable, TableMetatable } from "../table/metadata";

const { InitializationFailed } = DrizzlidbErrorCodeEnum;

interface DrizzlidbDatabaseConfig<TTables extends ReadonlyArray<Table>> {
	/** Abstracted driver implementation to support a variety of storage backends. */
	driver: StorageDriver;

	hooks?: {
		onConnect?(): Promisable<void>;
		onClose?(): Promisable<void>;
		onTrxStart?(): Promisable<void>;
		onTrxStop?(): Promisable<void>;
	};

	name: string;

	/** All the tables that the database will interface with via query builders must be listed here, since that database will intialize them internally.
	 *
	 * Failing to do this will throw at runtime.
	 */
	tables: TTables;
}

class DrizzlidbDatabase<TTables extends ReadonlyArray<Table>> {
	readonly #driver: StorageDriver;
	readonly #name: string;
	readonly #tables: TTables;

	#adapter?: StorageAdapter;
	#intializationPromise?: Promise<this>;
	#isInitialized = false;

	declare "~type": {
		anyTable: TTables[number];
	};

	constructor({ driver, name, tables }: DrizzlidbDatabaseConfig<TTables>) {
		this.#name = name;
		this.#driver = driver;
		this.#tables = tables;
	}

	/** Create a base query builder from a particular table */
	from<TTable extends (typeof this)["~type"]["anyTable"]>(
		table: TTable,
	): BaseQueryBuilder<TTable> {
		return new BaseQueryBuilder(table);
	}

	/** Manually create a transaction and have all db calls within implictly use it instead of recreating theirs */
	trx<TReturnVal>(
		tables: ReadonlyArray<(typeof this)["~type"]["anyTable"]>,
		mode: StorageTransactionMode,
		fn: () => Promise<TReturnVal>,
	): Promise<TReturnVal> {
		const adapter = this.#assertAdapterExists();

		return adapter.trx(
			tables.map((table) => table.name),
			mode,
			fn,
		);
	}

	#assertAdapterExists(): StorageAdapter {
		if (!this.#adapter)
			throw new DrizzlidbError({
				code: InitializationFailed,
				details: { database: this.#name },
				message: "Missing adapter. Did you forget to await `['~init']()`?",
			});

		return this.#adapter;
	}

	#getVersionToOpen(): number {
		// To ensure that adding new migrations to tables trigger a version upgrade, use the sum of their combined
		return this.#tables.reduce((totalVersionNumber, table) => {
			return totalVersionNumber + table.version;
		}, 0);
	}

	async #initializeInternalTables(adapter: StorageAdapter): Promise<void> {
		await Promise.all([
			TableMetatable["~init"](adapter),
			ColumnMetatable["~init"](adapter),
		]);
	}

	async #initializeUserTables(adapter: StorageAdapter): Promise<void> {
		await Promise.all(this.#tables.map((table) => table["~init"](adapter)));
	}

	/** Initializes the adapter and underlying table structures. */
	async "~init"(): Promise<this> {
		if (this.#isInitialized) return this;

		if (this.#intializationPromise) return this.#intializationPromise;

		this.#intializationPromise = new Promise((res, rej) => {
			this.#driver
				.open(this.#name, {
					upgrade: async (adapter) => {
						// Internal tables are initialized first since they store useful metadata that other tables use.
						await this.#initializeInternalTables(adapter);

						await this.#initializeUserTables(adapter);
					},
					version: this.#getVersionToOpen(),
				})
				.then((adapter) => {
					this.#adapter = adapter;

					res(this);
				})
				.catch(rej);
		});

		return this.#intializationPromise;
	}
}

export const createDatabase = async <TTables extends ReadonlyArray<Table>>(
	config: DrizzlidbDatabaseConfig<TTables>,
): Promise<DrizzlidbDatabase<TTables>> =>
	new DrizzlidbDatabase<TTables>(config)["~init"]();
