import type { Promisable } from "type-fest";
import type {
	StorageAdapter,
	StorageDriver,
	StorageTransaction,
	StorageTransactionMode,
} from "@/adapter/base";
import { DrizzlidbError, DrizzlidbErrorCodeEnum } from "@/error";
import type { AtLeastOne } from "@/shared/types/util";
import { InternalTableEnum } from "@/table/internal/enum";
import type { GetInternalTableSchema } from "@/table/internal/schema";
import { QueryBuilderContext } from "../query-builder/context";
import type { executeMigrations } from "../table/migration/executor";
import type { Table } from "../table/table";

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

type DatabaseTrxCallback = <TTable extends Table>(
	table: TTable,
) => QueryBuilderContext<TTable>;

export class DrizzlidbDatabase<
	TTables extends ReadonlyArray<Table>,
	// Generic shortcuts
	TAnyTable extends TTables[number] = TTables[number],
> {
	private readonly driver_: StorageDriver;
	private readonly name_: string;
	private readonly tables_: TTables;

	adapter_?: StorageAdapter;
	intializationPromise_?: Promise<this>;
	private isInitialized_ = false;

	constructor({ driver, name, tables }: DrizzlidbDatabaseConfig<TTables>) {
		this.name_ = name;
		this.driver_ = driver;
		this.tables_ = tables;
	}

	async close(): Promise<void> {
		await this.assertAdapterExists_().close();
	}

	async delete(): Promise<void> {
		await this.driver_.delete(this.name_);
	}

	async destroy(): Promise<void> {
		await this.driver_.destroy(this.name_);
	}

	/** Create a base query builder from a particular table.
	 *
	 * May reuse a given transaction or create one internally.
	 */
	from<TTable extends TAnyTable>(
		table: TTable,
		trx?: StorageTransaction,
	): QueryBuilderContext<TTable> {
		return new QueryBuilderContext(
			table,
			trx
				? { trx, type: "trx" }
				: { adapter: this.assertAdapterExists_(), type: "adapter" },
		);
	}

	/** Manually create a transaction and have all db calls within implictly use it instead of recreating new transactions per query.
	 *
	 * Useful for batch queries.
	 */
	trx<TReturnVal>(
		[firstTable, ...otherTables]: AtLeastOne<TTables[number]>,
		mode: StorageTransactionMode,
		fn: (from: DatabaseTrxCallback) => Promise<TReturnVal>,
	): Promise<TReturnVal> {
		const adapter = this.assertAdapterExists_();

		return adapter.trx(
			[
				firstTable.name,
				...otherTables.map((table) => table.name),
				...InternalTableEnum.$.values(),
			],
			mode,
			(trx) => fn((table) => this.from(table as never, trx)),
		);
	}

	private assertAdapterExists_(): StorageAdapter {
		if (!this.adapter_)
			throw new DrizzlidbError({
				code: DrizzlidbErrorCodeEnum.InternalError,
				message: `Missing adapter: ${this.name_}. Did you forget to await "['~init']()"?`,
			});

		return this.adapter_;
	}

	private getVersionToOpen_(): number {
		// To ensure that adding new migrations to tables trigger a version upgrade, use the sum of their combined
		return this.tables_.reduce((totalVersionNumber, table) => {
			return totalVersionNumber + table.version;
		}, 0);
	}

	private async initializeInternalTables_({
		schema,
	}: StorageAdapter): Promise<void> {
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
		await Promise.all(
			this.tables_.map((table) =>
				table["~init"](adapter, trx, migrationExecutor),
			),
		);
	}

	private shouldDynamicallyImportMigrationCode_(): boolean {
		if (this.tables_.some((table) => table["~pendingMigrations"].length))
			return true;

		return false;
	}

	/** Initializes the adapter and underlying table structures. */
	async "~init"(): Promise<this> {
		if (this.isInitialized_) return this;

		if (this.intializationPromise_) return this.intializationPromise_;

		this.intializationPromise_ = new Promise((res, rej) => {
			(async () => {
				/** NOTE: The reason why we don't dynamically import this within the table's initialization code is because, for idb adapters as of May 2026, unrelated awaits in transactions cause them to auto commit, so we have to move the import before the upgrade method is called */
				const migrationExecutor = this.shouldDynamicallyImportMigrationCode_()
					? (await import("../table/migration/executor")).executeMigrations
					: undefined;

				this.driver_
					.open(this.name_, {
						onUpgrade: async ({ adapter, trx }) => {
							// Internal tables are initialized first since they store useful metadata that other tables use.
							await this.initializeInternalTables_(adapter);

							await this.initializeUserTables_(adapter, trx, migrationExecutor);
						},
						version: this.getVersionToOpen_(),
					})
					.then((adapter) => {
						this.adapter_ = adapter;

						res(this);
					})
					.catch(rej);
			})();
		});

		return this.intializationPromise_;
	}
}

export const createDatabase = async <TTables extends ReadonlyArray<Table>>(
	config: DrizzlidbDatabaseConfig<TTables>,
): Promise<DrizzlidbDatabase<TTables>> =>
	new DrizzlidbDatabase<TTables>(config)["~init"]();
