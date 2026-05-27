import type { Promisable } from "type-fest";
import type {
	StorageAdapter,
	StorageDriver,
	StorageTransaction,
	StorageTransactionMode,
} from "../adapter/base";
import type { executeMigrations } from "../migration/executor";
import { BaseQueryBuilder } from "../query-builder/base";
import { DrizzlidbError, DrizzlidbErrorCodeEnum } from "../shared/error";
import type { Table } from "../table";
import { ColumnMetatable, TableMetatable } from "../table/metadata";

const { InitializationFailed, InternalError } = DrizzlidbErrorCodeEnum;

const METADATA_TABLES = [TableMetatable, ColumnMetatable] as const;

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

	constructor({ driver, name, tables }: DrizzlidbDatabaseConfig<TTables>) {
		this.#name = name;
		this.#driver = driver;
		this.#tables = tables;
	}

	/** Create a base query builder from a particular table */
	from<TTable extends TTables[number]>(
		table: TTable,
	): BaseQueryBuilder<TTable> {
		return new BaseQueryBuilder(table);
	}

	/** Manually create a transaction and have all db calls within implictly use it instead of recreating theirs */
	trx<TReturnVal>(
		tables: readonly [TTables[number], ...TTables[number][]],
		mode: StorageTransactionMode,
		fn: () => Promise<TReturnVal>,
	): Promise<TReturnVal> {
		const adapter = this.#assertAdapterExists();

		return adapter.trx(
			tables.map((table) => table.name) as [string, ...string[]],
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

	async #initializeInternalTables(
		adapter: StorageAdapter,
		trx: StorageTransaction,
		migrationExecutor: typeof executeMigrations,
	): Promise<void> {
		await Promise.all([
			METADATA_TABLES.map((table) =>
				table["~init"](adapter, trx, migrationExecutor),
			),
		]);
	}

	async #initializeUserTables(
		adapter: StorageAdapter,
		trx: StorageTransaction,
		migrationExecutor: typeof executeMigrations,
	): Promise<void> {
		await Promise.all(
			this.#tables.map((table) =>
				table["~init"](adapter, trx, migrationExecutor),
			),
		);
	}

	#shouldDynamicallyImportMigrationCode(): boolean {
		if (
			METADATA_TABLES.some((table) => table.version > 1) ||
			this.#tables.some((table) => table.version > 1)
		)
			return true;

		return false;
	}

	/** Initializes the adapter and underlying table structures. */
	async "~init"(): Promise<this> {
		if (this.#isInitialized) return this;

		if (this.#intializationPromise) return this.#intializationPromise;

		this.#intializationPromise = new Promise((res, rej) => {
			(async () => {
				/** NOTE: The reason why we don't dynamically import this within the table's initialization code is because, for idb adapters as of May 2026, unrelated awaits in transactions cause them to auto commit, so we have to move the import before the upgrade method is called */
				const migrationExecutor = this.#shouldDynamicallyImportMigrationCode()
					? (await import("../migration/executor")).executeMigrations
					: /** If there's no point of pulling in the executor code, then any function put here shouldn't be called anyway, so a thrower should be okay */
						((() => {
							throw new DrizzlidbError({
								code: InternalError,
								message:
									"Check if a dependent table runs the migratione executor when it shouldn't",
							});
						}) as unknown as typeof executeMigrations);

				this.#driver
					.open(this.#name, {
						upgrade: async ({ adapter, tx }) => {
							// Internal tables are initialized first since they store useful metadata that other tables use.
							await this.#initializeInternalTables(
								adapter,
								tx,
								migrationExecutor,
							);

							await this.#initializeUserTables(adapter, tx, migrationExecutor);
						},
						version: this.#getVersionToOpen(),
					})
					.then((adapter) => {
						this.#adapter = adapter;

						res(this);
					})
					.catch(rej);
			})();
		});

		return this.#intializationPromise;
	}
}

export const createDatabase = async <TTables extends ReadonlyArray<Table>>(
	config: DrizzlidbDatabaseConfig<TTables>,
): Promise<DrizzlidbDatabase<TTables>> =>
	new DrizzlidbDatabase<TTables>(config)["~init"]();
