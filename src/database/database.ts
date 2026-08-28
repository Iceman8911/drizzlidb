import type { IsNever, Promisable, ReadonlyDeep } from "type-fest";
import type {
	StorageAdapter,
	StorageDriver,
	StorageTransaction,
	StorageTransactionMode,
} from "@/adapter/base";
import { DrizzlidbError } from "@/error";
import {
	createAdapterError,
	createInternalError,
	createInvalidSchemaError,
} from "@/shared/error";
import { mapIterable } from "@/shared/iteration";
import type { AtLeastOne } from "@/shared/types/util";
import { isNotUndefined } from "@/shared/util";
import { InternalTableEnum } from "@/table/internal/enum";
import type { GetInternalTableSchema } from "@/table/internal/schema";
import { QueryBuilderContext } from "../query-builder/context";
import type { executeMigrations } from "../table/migration/executor";
import { MIN_TABLE_VERSION, Table } from "../table/table";

type DrizzlidbDatabaseHookEvents = {
	connect: never;
	close: never;
	trxStart: { tables: AtLeastOne<string>; mode: StorageTransactionMode };
	trxEnd: { tables: AtLeastOne<string>; mode: StorageTransactionMode };
	delete: never;
	destroy: never;
};

type DrizzlidbDatabaseHookEventOccurences = "before" | "after";

type DrizzlidbDatabaseHooks = {
	[KEvent in keyof DrizzlidbDatabaseHookEvents as `on${Capitalize<DrizzlidbDatabaseHookEventOccurences>}${Capitalize<KEvent>}`]?: (
		...args: IsNever<DrizzlidbDatabaseHookEvents[KEvent]> extends true
			? []
			: [ctx: ReadonlyDeep<DrizzlidbDatabaseHookEvents[KEvent]>]
	) => Promisable<void>;
};

interface DrizzlidbDatabaseConfig<TTables extends AtLeastOne<Table>> {
	/** Abstracted driver implementation to support a variety of storage backends. */
	driver: StorageDriver;

	/** Event hooks for observability, side-effects, etc.
	 *
	 * NOTE: Since database-level hooks cannot change behaviour, they are not explicitly awaited.
	 */
	hooks?: DrizzlidbDatabaseHooks;

	name: string;

	/** All the tables that the database will interface with via query builders must be listed here, since that database will intialize them internally.
	 *
	 * Failing to do this will throw at runtime.
	 */
	tables: TTables;
}

type TableOrName = Table | string;

type NormalizeToTableName<TNameOrType extends TableOrName> =
	TNameOrType extends Table ? TNameOrType["name"] : TNameOrType;

type GetTableFromDatabase<
	TDbTables extends AtLeastOne<Table>,
	TName extends string,
	// Cached helpers
	TPossiblyExtractedTable = Extract<TDbTables[number], { name: TName }>,
> = TPossiblyExtractedTable extends Table ? TPossiblyExtractedTable : never;

type DatabaseTransactionCallback<TScopedTables extends AtLeastOne<Table>> = <
	TSelectedTableNameOrReference extends
		| TScopedTables[number]
		| TScopedTables[number]["name"],
>(
	table: TSelectedTableNameOrReference,
) => QueryBuilderContext<
	GetTableFromDatabase<
		TScopedTables,
		NormalizeToTableName<TSelectedTableNameOrReference>
	>
>;

export class DrizzlidbDatabase<
	TTables extends AtLeastOne<Table> = AtLeastOne<Table>,
	// Generic shortcuts
	TAnyTable extends TTables[number] = TTables[number],
	TAnyTableOrName extends TAnyTable | TAnyTable["name"] =
		| TAnyTable
		| TAnyTable["name"],
> {
	private adapter_?: StorageAdapter;
	private readonly driver_: StorageDriver;
	private readonly hooks_: DrizzlidbDatabaseHooks;
	private initializationPromise_?: Promise<this>;
	private isDeleted_ = false;
	private isInitialized_ = false;
	private isOpen_ = false;
	private readonly name_: string;
	/** Indexed by the table name */
	private readonly tables_: ReadonlyMap<string, Table>;
	private version_: number | undefined;

	constructor({
		driver,
		name,
		tables,
		hooks = {},
	}: DrizzlidbDatabaseConfig<TTables>) {
		const mappedTables = new Map<string, Table>();

		for (const table of tables) {
			const tableName = table.name;

			if (mappedTables.has(tableName))
				throw createInvalidSchemaError(`Duplicate table name '${tableName}'`);
			else mappedTables.set(tableName, table);
		}

		this.name_ = name;
		this.driver_ = driver;
		this.hooks_ = hooks;
		this.tables_ = mappedTables;
	}

	/** Is `true` only if the database has been initialized successfully and is open, else `false` */
	get isOpen(): boolean {
		return this.isOpen_;
	}

	get name(): string {
		return this.name_;
	}

	/** The version the database was opened at */
	get version(): number {
		if (isNotUndefined(this.version_)) return this.version_;

		let totalVersionNumber = 0;

		for (const table of this.tables_.values()) {
			totalVersionNumber +=
				MIN_TABLE_VERSION + table["~pendingMigrations"].length;
		}

		if (!totalVersionNumber)
			throw createInvalidSchemaError(
				`The database '${this.name_}' doesn't have tables.`,
			);

		this.version_ = totalVersionNumber;

		return totalVersionNumber;
	}

	/** Closes the database connection, waiting for in-flight transactions to complete */
	async close(): Promise<void> {
		if (!this.isOpen_) return;

		void this.hooks_.onBeforeClose?.();

		await this.assertAdapterExists_().close();

		this.setVariablesForClosing_();

		void this.hooks_.onAfterClose?.();
	}

	/** Deletes the database, only if closed.
	 *
	 * @throws {DrizzlidbError} if the database is currently open and in use.
	 */
	async delete(): Promise<void> {
		if (this.isDeleted_) return;

		if (this.isOpen_)
			throw createAdapterError(
				`Database '${this.name_}' cannot be deleted while open. Call '.close()' first, or use '.destroy()'`,
			);

		void this.hooks_.onBeforeDelete?.();

		await this.driver_.delete(this.name_);

		this.setVariablesForDeletion_();

		void this.hooks_.onAfterDelete?.();
	}

	/** Closes the database (waiting for in-flight transactions to finish), then deletes it. */
	async destroy(): Promise<void> {
		if (!this.isOpen_ && this.isDeleted_) return;

		void this.hooks_.onBeforeDestroy?.();

		await this.driver_.destroy(this.name_);

		this.setVariablesForClosing_();
		this.setVariablesForDeletion_();

		void this.hooks_.onAfterDestroy?.();
	}

	/** Create a base query builder from the given table.
	 *
	 * Automatically creates an isolated transaction solely for this query.
	 *
	 * @throws {DrizzlidbError} if the database wasn't initialized properly.
	 */
	from<
		TSelectedTableNameOrReference extends TAnyTableOrName,
		// Cached references
		TNormalizedName extends
			string = NormalizeToTableName<TSelectedTableNameOrReference>,
	>(
		tableNameOrReference: TSelectedTableNameOrReference,
	): QueryBuilderContext<GetTableFromDatabase<TTables, TNormalizedName>> {
		const adapter = this.assertAdapterExists_();

		return new QueryBuilderContext(
			this.normalizeTableNameOrReference_(tableNameOrReference),
			adapter,
		);
	}

	/**
	 * Opens the database connection.
	 *
	 * @throws {DrizzlidbError} if the database wasn't initialized properly or is deleted.
	 * @returns A promise resolving to the database instance.
	 */
	async open(): Promise<this> {
		if (this.isDeleted_)
			throw createInternalError(
				`Database '${this.name_}' has been deleted and cannot be opened`,
			);

		if (this.isOpen_) return this;

		return this["~init"]();
	}

	/** Manually create a transaction and have all db calls within implictly use it instead of recreating new transactions per query.
	 *
	 * Useful for batch queries and ACID-compliant actions.
	 *
	 * @throws {DrizzlidbError} if the database wasn't initialized properly or is deleted.
	 */
	async trx<TScopedTables extends AtLeastOne<TAnyTable>, TReturnVal>(
		[firstTable, ...otherTables]: TScopedTables,
		mode: StorageTransactionMode,
		trxCallback: (
			from: DatabaseTransactionCallback<TScopedTables>,
		) => Promise<TReturnVal>,
	): Promise<TReturnVal> {
		const adapter = this.assertAdapterExists_();

		const firstTableName = firstTable.name;
		const otherTableNames = otherTables.map((table) => table.name);

		const hookPayload: DrizzlidbDatabaseHookEvents["trxStart"] = {
			mode,
			tables: [firstTableName, ...otherTableNames],
		};

		void this.hooks_.onBeforeTrxStart?.(hookPayload);

		const result = await adapter.trx(
			[
				firstTableName,
				...otherTableNames,

				// Internal tables should always be available for any given transaction
				...InternalTableEnum.$.values(),
			],
			mode,
			(trx) =>
				trxCallback(
					(tableNameOrReference) =>
						new QueryBuilderContext(
							this.normalizeTableNameOrReference_(tableNameOrReference),
							adapter,
							trx,
						),
				),
		);

		void this.hooks_.onAfterTrxStart?.(hookPayload);

		return result;
	}

	private assertAdapterExists_(): StorageAdapter {
		if (!this.adapter_)
			throw createInternalError(
				`Missing adapter: ${this.name_}. Did you forget to await "['~init']()"?`,
			);

		return this.adapter_;
	}

	private setVariablesForClosing_(): void {
		this.isOpen_ = false;
		this.isInitialized_ = false;
		this.initializationPromise_ = undefined;
		this.adapter_ = undefined;
	}

	private setVariablesForDeletion_(): void {
		this.isDeleted_ = true;
	}

	private async initializeInternalTables_(
		{ schema }: StorageAdapter,
		trx: StorageTransaction,
	): Promise<void> {
		const promises: Promise<void>[] = [];

		for (const internalTableName of InternalTableEnum.$.values()) {
			switch (internalTableName) {
				case InternalTableEnum.TableMeta: {
					const pk: GetInternalTableSchema<typeof internalTableName>["pk"] =
						"name";

					promises.push(
						schema.createTable({
							name: internalTableName,
							options: { pathData: [pk] },
							trx,
						}),
					);

					break;
				}

				default:
					throw DrizzlidbError.fromNever(internalTableName);
			}
		}

		await Promise.all(promises);
	}

	private async initializeUserTables_(
		adapter: StorageAdapter,
		trx: StorageTransaction,
		migrationExecutor?: typeof executeMigrations,
	): Promise<void> {
		await Promise.all([
			...mapIterable(this.tables_.values(), (table) =>
				table["~init"](adapter, trx, migrationExecutor),
			),
		]);
	}

	private shouldDynamicallyImportMigrationCode_(): boolean {
		for (const table of this.tables_.values()) {
			if (table["~pendingMigrations"].length) return true;
		}

		return false;
	}

	private normalizeTableNameOrReference_(nameOrTable: TableOrName): Table {
		const tableName =
			nameOrTable instanceof Table ? nameOrTable.name : nameOrTable;

		const table = this.tables_.get(tableName);

		if (!table)
			throw createInvalidSchemaError(
				`Table '${tableName}' is missing. Ensure it is included during database initialization`,
			);

		return table;
	}

	/**
	 * Database adapter for testing.
	 *
	 * @internal
	 */
	get "~adapter"(): StorageAdapter {
		return this.assertAdapterExists_();
	}

	/** Initializes the adapter and underlying table structures.
	 *
	 * @internal
	 */
	async "~init"(): Promise<this> {
		if (this.isInitialized_) return this;

		if (this.initializationPromise_) return this.initializationPromise_;

		this.initializationPromise_ = new Promise((res, rej) => {
			(async () => {
				/** NOTE: The reason why we don't dynamically import this within the table's initialization code is because, for idb adapters as of May 2026, unrelated awaits in transactions cause them to auto commit, so we have to move the import before the upgrade method is called */
				const migrationExecutor = this.shouldDynamicallyImportMigrationCode_()
					? (await import("../table/migration/executor")).executeMigrations
					: undefined;

				this.driver_
					.open(this.name_, {
						onUpgrade: async ({ adapter, trx }) => {
							// Internal tables are initialized first since they store useful metadata that other tables use.
							await this.initializeInternalTables_(adapter, trx);

							await this.initializeUserTables_(adapter, trx, migrationExecutor);
						},
						version: this.version,
					})
					.then((adapter) => {
						this.adapter_ = adapter;
						this.isInitialized_ = true;
						this.isOpen_ = true;

						res(this);
					})
					.catch((e) => {
						this.initializationPromise_ = undefined;

						rej(e);
					});
			})();
		});

		return this.initializationPromise_;
	}
}

export const createDatabase = async <TTables extends AtLeastOne<Table>>(
	config: DrizzlidbDatabaseConfig<TTables>,
): Promise<DrizzlidbDatabase<TTables>> =>
	new DrizzlidbDatabase<TTables>(config)["~init"]();
