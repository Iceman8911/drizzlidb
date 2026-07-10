import type { StorageAdapter, StorageTransaction } from "@repo/adapter/base";
import {
	getColumnFromColumnLike,
	getFullKeyPathFromColumnLike,
} from "../../../column/base";
import { SerialColumn } from "../../../column/serial";
import type {
	IdxBuilderResult,
	PrimaryKeyBuilderResult,
} from "./index-builder";
import type { TableColumnRecord } from "./shared/column";

interface TableInitializerProps {
	readonly cols: TableColumnRecord;
	readonly idxs: ReadonlyArray<IdxBuilderResult>;
	readonly name: string;
	readonly pk: PrimaryKeyBuilderResult;
}

/** Uses table metadata to intialize the preliminary schema. */
export class TableInitializer {
	#props: TableInitializerProps;

	constructor(props: TableInitializerProps) {
		this.#props = props;
	}

	/** Initializes the intial schema in the given adapter.
	 *
	 * It is indempotent, so successive calls do nothing.
	 */
	async init(adapter: StorageAdapter, trx: StorageTransaction): Promise<void> {
		await this.#initTableSchema(adapter, trx);

		await this.#initIndexesAndConstraints(adapter, trx);
	}

	async #initIndexesAndConstraints(
		adapter: StorageAdapter,
		trx: StorageTransaction,
	): Promise<void> {}

	async #initTableSchema(
		adapter: StorageAdapter,
		trx: StorageTransaction,
	): Promise<void> {
		const { name, pk } = this.#props;

		if (await adapter.schema.hasTable({ name, trx })) return;

		const [firstColumnLike, ...otherColumnLikes] = pk.columnLikes;

		const isCompositePk = !!otherColumnLikes.length;

		const shouldAutoIncrementPk =
			!isCompositePk &&
			getColumnFromColumnLike(firstColumnLike) instanceof SerialColumn;

		await adapter.schema.createTable({
			name,
			options: {
				autoIncrement: shouldAutoIncrementPk,
				pathData: [getFullKeyPathFromColumnLike(firstColumnLike)],
			},
			trx,
		});
	}
}

// /** Initializes the indexes for the table in the adapter (if needed) */
// async #ensureAdapterIndexes(
// 	adapter: StorageAdapter,
// 	trx: StorageTransaction,
// ): Promise<void> {
// 	// Process single column indexes
// 	for (const column of this.#iterableCols()) {
// 		const { idxs, type: columnType } = column["~cfg"];

// 		for (const idx of idxs ?? []) {
// 			const { name, path: idxPath, type } = idx;

// 			await adapter.schema.createIndex({
// 				name,
// 				options: {
// 					keyPath: idxPath ? `${column.name}.${idxPath}` : column.name,
// 					kind: "single",
// 					multiEntry: type === ColumnIndexTypeEnum.MultiEntry,
// 					type: columnType,
// 					unique:
// 						type === ColumnIndexTypeEnum.Unique ||
// 						type === ColumnIndexTypeEnum.Primary,
// 				},
// 				table: this.name,
// 				trx,
// 			});
// 		}
// 	}

// 	// Process composite indexes
// 	for (const idx of this.#intialCompositeIdxs) {
// 		switch (idx.type) {
// 			case ColumnIndexTypeEnum.CompositeUnique:
// 			case ColumnIndexTypeEnum.CompositeIndex: {
// 				const keyPaths: string[] = [];
// 				const types: StorageSchemaColumnType[] = [];

// 				for (const colLike of idx.columns) {
// 					keyPaths.push(
// 						colLike.type === "col"
// 							? colLike.column.name
// 							: `${colLike.column.name}.${colLike.path}`,
// 					);

// 					types.push(colLike.column["~cfg"].type);
// 				}

// 				await adapter.schema.createIndex({
// 					name: idx.name,
// 					options: {
// 						keyPath: keyPaths,
// 						kind: "composite",
// 						type: types,
// 						unique: idx.type === ColumnIndexTypeEnum.CompositeUnique,
// 					},
// 					table: this.name,
// 					trx,
// 				});

// 				break;
// 			}

// 			case ColumnIndexTypeEnum.CompositePrimary:
// 				break;

// 			default:
// 				throw DrizzlidbError.fromNever(idx.type);
// 		}
// 	}
// }

// /** Intializes the underlying table in the adapter (if needed) and returns it */
// async #ensureAdapterTableExists(
// 	adapter: StorageAdapter,
// 	trx: StorageTransaction,
// ): Promise<void> {
// 	if (
// 		await adapter.schema.hasTable({
// 			name: this.name,
// 			trx,
// 		})
// 	) {
// 		return;
// 	}

// 	const pkConstraint = this.#getPkConstraint();

// 	const isCompositeConstraint = Array.isArray(pkConstraint);

// 	// Auto increment is only valid for a single non-composite numeric primary key
// 	const isAutoIncrement = !!(
// 		!isCompositeConstraint &&
// 		pkConstraint.column instanceof NumberColumn &&
// 		pkConstraint.column["~cfg"].isAutoIncrementing
// 	);

// 	let otherOptions: StorageSchemaIndexLikeOptions;

// 	if (isCompositeConstraint) {
// 		const keyPaths: string[] = [];
// 		const types: StorageSchemaColumnType[] = [];

// 		for (const {
// 			column: { name, "~cfg": config },
// 			path,
// 		} of pkConstraint) {
// 			keyPaths.push(path ? `${name}.${path}` : name);
// 			types.push(config.type);
// 		}

// 		otherOptions = {
// 			keyPath: keyPaths,
// 			kind: "composite",
// 			type: types,
// 		};
// 	} else {
// 		otherOptions = {
// 			keyPath: pkConstraint.path
// 				? `${pkConstraint.column.name}.${pkConstraint.path}`
// 				: pkConstraint.column.name,
// 			kind: "single",
// 			type: pkConstraint.column["~cfg"].type,
// 		};
// 	}

// 	await adapter.schema.createTable({
// 		name: this.name,
// 		options: {
// 			autoIncrement: isAutoIncrement,
// 			...otherOptions,
// 		},
// 		trx,
// 	});
// }
