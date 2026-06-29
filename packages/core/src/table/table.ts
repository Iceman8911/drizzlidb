/** biome-ignore-all lint/complexity/noBannedTypes: <Generics stuff> */
// biome-ignore-all lint/suspicious/noExplicitAny: <Something about invarinace with the `.migrate()` method>

import type {
	StorageAdapter,
	StorageSchemaColumnType,
	StorageSchemaIndexLikeOptions,
	StorageTable,
	StorageTransaction,
} from "@repo/adapter/base";
import { RESERVED_ROW_METADATA_IDENTIFIER } from "@repo/adapter/shared";
import { DrizzlidbError, DrizzlidbErrorCodeEnum } from "@repo/error";
import type { ColumnTypeEnum } from "@repo/shared/column";
import type { Column, ColumnBuilder, ColumnId } from "./../column/base";
import { NumberColumn } from "./../column/number";
import { ColumnIndexTypeEnum } from "../column/shared/enum";
import {
	type MigrationAnyColumnOperations,
	MigrationBuilder,
} from "./../migration/builder";
import type { executeMigrations } from "./../migration/executor";
import { createReservedIdentifierError } from "../shared/error";
import {
	makeTableCompositeIdxMethods,
	type TableCompositeIdxCallback,
	type TableCompositeIdxObject,
} from "./../table/composite-index-callback";
import type {
	InferTableColumnRecordType,
	MapBuilderRecordToColumns,
	TableColumnBuilderRecord,
	TableColumnRecord,
} from "./../table/shared/column";

/** Normalized primary column and path for indexing */
interface PrimaryColumnAndPath {
	column: Column;
	path?: string;
}

type ColumnToCompositeIndexMap = Map<
	ColumnId,
	ReadonlyArray<TableCompositeIdxObject>
>;

// TODO: retun a typescript error if more than 1 column is set to a primary key
// TODO: Support sharding (i.e. `users` will be stored as `users_1`, `users_2`, etc)
export class Table<
	const TName extends string = any,
	const TColumnBuilders extends TableColumnBuilderRecord = any,
> {
	declare $infer: {
		insert: InferTableColumnRecordType<
			MapBuilderRecordToColumns<TColumnBuilders>,
			"insert"
		>;

		select: InferTableColumnRecordType<
			MapBuilderRecordToColumns<TColumnBuilders>,
			"select"
		>;

		update: InferTableColumnRecordType<
			MapBuilderRecordToColumns<TColumnBuilders>,
			"update"
		>;
	};

	/** Solely to reduce type repetition */
	private declare _type: {
		cols: MapBuilderRecordToColumns<TColumnBuilders>;
	};

	#intialCompositeIdxs: ReadonlyArray<TableCompositeIdxObject> = [];
	#initPromise?: Promise<this>;
	#isInitialized = false;
	/** This is an array of promises so i can lazyload the migration builder code */
	#migrations: MigrationAnyColumnOperations[] = [];

	// Intialize to an empty object since it will be filled up in the constructor
	/** Table columns */
	columns: typeof this._type.cols = {} as never;
	/** For easily getting all composite indexes that include a given column. */
	readonly "~compositeIdxMap": ColumnToCompositeIndexMap = new Map();

	constructor(
		public readonly name: TName,
		columnBuilders: TColumnBuilders,
		compositeIdxCb?: TableCompositeIdxCallback<typeof this._type.cols>,
	) {
		if (RESERVED_ROW_METADATA_IDENTIFIER in columnBuilders)
			throw createReservedIdentifierError(RESERVED_ROW_METADATA_IDENTIFIER);

		let existingPrimaryIdx:
			| {
					name: string;
					type: ColumnTypeEnum;
			  }
			| undefined;

		for (const key in columnBuilders) {
			// biome-ignore lint/style/noNonNullAssertion: <This is bounded and can never be null>
			const column = columnBuilders[key]!["~build"](this, key);

			const hasPrimaryIdx = column["~hasIdxType"](ColumnIndexTypeEnum.Primary);

			if (hasPrimaryIdx) {
				// Enforce a maximum of 1 primary keys
				if (existingPrimaryIdx) {
					throw new DrizzlidbError({
						code: DrizzlidbErrorCodeEnum.ConstraintViolation,
						details: {
							columns: [column.name, existingPrimaryIdx.name],
							kind: "primary-key",
							table: this.name,
						},
						message: `Cannot have more than a single primary key constraint in ${this.name}. Tried to replace column '${existingPrimaryIdx.name}'.`,
					});
				}

				existingPrimaryIdx = {
					name: column.name,
					type: column["~cfg"].type.column,
				};
			}

			//@ts-expect-error converting column builders to their respective types
			this.columns[key] = column;
		}

		const compositeIdxs =
			compositeIdxCb?.(
				this.columns,
				makeTableCompositeIdxMethods<typeof this._type.cols>(this.name),
			) ?? [];

		const compositePrimaryIdxs = compositeIdxs.filter(
			(idx) => idx.type === ColumnIndexTypeEnum.CompositePrimary,
		);

		// Enforce a maximum of 1 composite primary key, since multiple composite primary keys on the same table would conflict with each other and indexedDB semantics
		if (compositePrimaryIdxs.length > 1) {
			const [firstCompositePrimaryIdx = [], ...otherCompositePrimaryIdxs] =
				compositePrimaryIdxs.map((idx) =>
					idx.columns.map((col) => col.column.name),
				);

			throw new DrizzlidbError({
				code: DrizzlidbErrorCodeEnum.ConstraintViolation,
				details: {
					columns: otherCompositePrimaryIdxs
						.map((cols) => cols.join(", "))
						.concat(firstCompositePrimaryIdx.join(", ")),
					kind: "primary-key",
					table: this.name,
				},
				message:
					"Multiple composite primary keys defined. Only a single primary key constraint is allowed per table.",
			});
		}

		// Ensure that a if a composite primary key is created, a non-composite primary key doesn't exist before hand
		if (compositePrimaryIdxs.length === 1 && existingPrimaryIdx) {
			throw new DrizzlidbError({
				code: DrizzlidbErrorCodeEnum.ConstraintViolation,
				details: {
					// biome-ignore lint/style/noNonNullAssertion: <This can never be nullish since it's checked in the if statement>
					columns: compositePrimaryIdxs[0]!.columns
						.map((col) => col.column.name)
						.concat(existingPrimaryIdx.name),
					kind: "primary-key",
					table: this.name,
				},
				message: `Pre-existing primary key in ${this.name} conflicts with composite key creation.`,
			});
		}

		this.#intialCompositeIdxs = compositeIdxs;

		// Populate the private-ish map for use elsewhere
		for (const compositeIdx of compositeIdxs) {
			for (const { column } of compositeIdx.columns) {
				const arr = this["~compositeIdxMap"].get(column.id) ?? [];

				this["~compositeIdxMap"].set(column.id, arr.concat(compositeIdx));
			}
		}
	}

	get c(): typeof this._type.cols {
		return this.columns;
	}

	/** Returns the intended version number based off the amount of migrations */
	get version() {
		return this.#migrations.length + 1;
	}

	/** Chainable migrations.
	 *
	 * You can add, drop, or create composite indexes with the provided migration builder from the callback. Within a single migration, operations are carried out in the same order you created them.
	 *
	 * Adding or removing primary key constraints (single or composite) is not allowed since it requires a full table rebuild (which is out-of-scope for this method), and will throw runtime errors. Use `.recreate()` for such
	 *
	 * NOTE: Previously created migrations should not be changed! The engine uses the order of migration creation alongisde internal versioning metadata to determine what migrations to run, so changing previous migrations may cause unintended consequences and errors. Just chain a new migration on top of the previous ones instead.
	 */
	migrate<const TMigratedBuilders extends TableColumnBuilderRecord>(
		migrator: (
			/** Chained builder for ergonomically adding or dropping columns. */
			migrator: MigrationBuilder<TColumnBuilders>,
		) => MigrationBuilder<TMigratedBuilders>,
	): Table<TName, TMigratedBuilders> {
		const migration = migrator(new MigrationBuilder<TColumnBuilders>());

		this.#migrations.push(migration["~build"]());

		return this as Table;
	}

	/**
	 * Recreates the entire table from scratch. This is useful for when you want to make breaking changes to the table schema, such as changing primary key constraints, that are not supported by the `.migrate()` method, while additionally allowing you to map the data from the old schema to the new one within the callback. Note that this will be significantly more expensive than using `migrate`, especially with large tables, so it should only be used when necessary.
	 */
	recreate() {
		// TODO
	}

	/** Initializes the indexes for the table in the adapter (if needed) */
	async #ensureAdapterIndexes(
		adapter: StorageAdapter,
		trx: StorageTransaction,
	): Promise<void> {
		// Process single column indexes
		for (const column of this.#iterableCols()) {
			const { idxs, type: columnType } = column["~cfg"];

			for (const idx of idxs ?? []) {
				const { name, path: idxPath, type } = idx;

				await adapter.schema.createIndex({
					name,
					options: {
						keyPath: idxPath ? `${column.name}.${idxPath}` : column.name,
						kind: "single",
						multiEntry: type === ColumnIndexTypeEnum.MultiEntry,
						type: columnType,
						unique:
							type === ColumnIndexTypeEnum.Unique ||
							type === ColumnIndexTypeEnum.Primary,
					},
					table: this.name,
					trx,
				});
			}
		}

		// Process composite indexes
		for (const idx of this.#intialCompositeIdxs) {
			switch (idx.type) {
				case ColumnIndexTypeEnum.CompositeUnique:
				case ColumnIndexTypeEnum.CompositeIndex: {
					const keyPaths: string[] = [];
					const types: StorageSchemaColumnType[] = [];

					for (const colLike of idx.columns) {
						keyPaths.push(
							colLike.type === "col"
								? colLike.column.name
								: `${colLike.column.name}.${colLike.path}`,
						);

						types.push(colLike.column["~cfg"].type);
					}

					await adapter.schema.createIndex({
						name: idx.name,
						options: {
							keyPath: keyPaths,
							kind: "composite",
							type: types,
							unique: idx.type === ColumnIndexTypeEnum.CompositeUnique,
						},
						table: this.name,
						trx,
					});

					break;
				}

				case ColumnIndexTypeEnum.CompositePrimary:
					break;

				default:
					throw DrizzlidbError.fromNever(idx.type);
			}
		}
	}

	/** Intializes the underlying table in the adapter (if needed) and returns it */
	async #ensureAdapterTableExists(
		adapter: StorageAdapter,
		trx: StorageTransaction,
	): Promise<void> {
		if (
			await adapter.schema.hasTable({
				name: this.name,
				trx,
			})
		) {
			return;
		}

		const pkConstraint = this.#getPkConstraint();

		const isCompositeConstraint = Array.isArray(pkConstraint);

		// Auto increment is only valid for a single non-composite numeric primary key
		const isAutoIncrement = !!(
			!isCompositeConstraint &&
			pkConstraint.column instanceof NumberColumn &&
			pkConstraint.column["~cfg"].isAutoIncrementing
		);

		let otherOptions: StorageSchemaIndexLikeOptions;

		if (isCompositeConstraint) {
			const keyPaths: string[] = [];
			const types: StorageSchemaColumnType[] = [];

			for (const {
				column: { name, "~cfg": config },
				path,
			} of pkConstraint) {
				keyPaths.push(path ? `${name}.${path}` : name);
				types.push(config.type);
			}

			otherOptions = {
				keyPath: keyPaths,
				kind: "composite",
				type: types,
			};
		} else {
			otherOptions = {
				keyPath: pkConstraint.path
					? `${pkConstraint.column.name}.${pkConstraint.path}`
					: pkConstraint.column.name,
				kind: "single",
				type: pkConstraint.column["~cfg"].type,
			};
		}

		await adapter.schema.createTable({
			name: this.name,
			options: {
				autoIncrement: isAutoIncrement,
				...otherOptions,
			},
			trx,
		});
	}

	/**
	 * @returns the primary key column(s) of the table
	 */
	#getPkConstraint(): PrimaryColumnAndPath | PrimaryColumnAndPath[] {
		for (const column of this.#iterableCols()) {
			const columnConfig = column["~cfg"];

			const primaryIdxData = columnConfig.idxs?.find(
				(idx) => idx.type === ColumnIndexTypeEnum.Primary,
			);

			if (primaryIdxData) {
				return { column, path: primaryIdxData.path };
			}
		}

		let primaryIdx: TableCompositeIdxObject | undefined;

		for (const idxs of this["~compositeIdxMap"].values()) {
			const found = idxs.find(
				(idx) => idx.type === ColumnIndexTypeEnum.CompositePrimary,
			);
			if (found) {
				primaryIdx = found;
				break;
			}
		}

		if (primaryIdx) {
			return primaryIdx.columns.map((resolvedCol) => ({
				column: resolvedCol.column,
				path: resolvedCol.type === "path" ? resolvedCol.path : undefined,
			}));
		}

		throw new DrizzlidbError({
			code: DrizzlidbErrorCodeEnum.ConstraintViolation,
			message: `No primary key constraint found for table ${this.name}. Every table must have a single primary key constraint.`,
		});
	}

	*#iterableCols() {
		for (const key in this.columns) {
			// biome-ignore lint/style/noNonNullAssertion: <This is bounded and can never be nullish>
			yield this.columns[key]!;
		}
	}

	/** Returns the underlying table in the adapter
	 *
	 * @throws if the underlying table representation in the adapter doesn't exist. Likely if the table's `~init()` method hasn't been called.
	 */
	"~table"(trx: StorageTransaction): StorageTable<this["$infer"]["select"]> {
		return trx.table(this.name);
	}

	/** Lazy intialization of a table to storage via the adapter.
	 *
	 * Uses the column builders and other provided data to intialize the table, if not present.
	 *
	 * NOTE: For consistency, this must be called only during database upgrades (to abide to indexedDB semantics), and no unrelated awaits should be called
	 *
	 * @throws if the adapter fails to initialize the table in storage, or the table underneath doesn't match the expected schema.
	 * @returns the same table instance
	 */
	async "~init"(
		adapter: StorageAdapter,
		trx: StorageTransaction,
		migrationExecutor?: typeof executeMigrations,
	): Promise<this> {
		if (this.#isInitialized) return this;

		if (this.#initPromise) return this.#initPromise;

		this.#initPromise = new Promise<this>((res, rej) =>
			(async () => {
				try {
					await this.#ensureAdapterTableExists(adapter, trx);

					await this.#ensureAdapterIndexes(adapter, trx);

					// If no migrations are used, no point in pulling in the migration code.
					if (this.#migrations.length) {
						if (!migrationExecutor)
							throw new DrizzlidbError({
								code: DrizzlidbErrorCodeEnum.InternalError,
								message: "Migration executor required but missing",
							});

						const migratedColumnRecord: TableColumnRecord =
							await migrationExecutor({
								adapter,
								migrations: this.#migrations,
								table: this,
								trx,
							});

						// Replace the table's columns
						this.columns = migratedColumnRecord as never;

						// After a successful migration, we can update the version number of the table and get rid of the migration operations to free up memory since they are no longer needed.
						this.#migrations = [];
					}

					this.#isInitialized = true;

					res(this);
				} catch (e) {
					rej(e);
				}
			})(),
		);

		return this.#initPromise;
	}

	/** The key-path(s) of the table's primary key, as resolved at table creation.
	 *  - length 1 ⇒ single PK
	 *  - length N ⇒ composite PK; row's PK is the array of each path's value
	 *
	 * NOTE: each key path starts with the column name
	 */
	"~getPkKeyPaths"(): readonly [string, ...string[]] {
		const c = this.#getPkConstraint();
		return Array.isArray(c)
			? (c.map(({ column: { name }, path }) =>
					path ? `${name}.${path}` : name,
				) as [string, ...string[]])
			: [c.path ? `${c.column.name}.${c.path}` : c.column.name];
	}
}

export const createTable = <
	const TName extends string,
	const TColumnBuilders extends Record<string, ColumnBuilder>,
>(
	name: TName,
	columnBuilders: TColumnBuilders,
	compositeIdxCbs?: TableCompositeIdxCallback<
		MapBuilderRecordToColumns<TColumnBuilders>
	>,
): Table<TName, TColumnBuilders> =>
	new Table<TName, TColumnBuilders>(name, columnBuilders, compositeIdxCbs);
