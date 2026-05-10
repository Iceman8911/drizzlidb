import type { SimplifyDeep, UnionToIntersection } from "type-fest";
import type { BaseColumn, BaseColumnBuilder } from "../column/base";
import { ColumnBuilderHelper } from "../column/shared/column-builder-helpers";
import { ColumnHelper } from "../column/shared/column-helpers";
import type { ColumnTypeEnum } from "../shared/column";
import { DrizzlidbError, DrizzlidbErrorCodeEnum } from "../shared/error";
import type { IndexedDbLikeAdapter } from "../shared/types/idb";
import {
	type TableCompositeIdxCallback,
	type TableCompositeIdxObject,
	tableCompositeIdxMethodRecord,
} from "./composite-index-callback";
import type {
	TableColumnBuilderRecord,
	TableColumnRecord,
} from "./shared/column";

type ConvertBuilderToColumn<
	TBuilder extends BaseColumnBuilder,
	TKeyName extends string,
> =
	TBuilder extends BaseColumnBuilder<infer RName, infer RState>
		? BaseColumn<string extends RName ? TKeyName : RName, RState>
		: never;

type MapBuilderRecordToColumns<TBuilders extends TableColumnBuilderRecord> = {
	[K in keyof TBuilders & string]: ConvertBuilderToColumn<TBuilders[K], K>;
};

type InferTablePayload<
	TColumns extends TableColumnRecord,
	TMode extends keyof BaseColumn["$infer"],
> = SimplifyDeep<
	UnionToIntersection<TColumns[keyof TColumns]["$infer"][TMode]>
>;

// TODO: retun a typescript error if more than 1 column is set to a primary key
// TODO: Support compound indexes
// TODO: Support sharding (i.e. `users` will be stored as `users_1`, `users_2`, etc)
class Table<
	const TName extends string,
	const TColumnBuilders extends TableColumnBuilderRecord,
> {
	declare $infer: {
		insert: InferTablePayload<
			MapBuilderRecordToColumns<TColumnBuilders>,
			"insert"
		>;

		select: InferTablePayload<
			MapBuilderRecordToColumns<TColumnBuilders>,
			"select"
		>;

		update: InferTablePayload<
			MapBuilderRecordToColumns<TColumnBuilders>,
			"update"
		>;
	};

	/** Solely to reduce type repetition */
	private declare _type: {
		columns: MapBuilderRecordToColumns<TColumnBuilders>;
	};

	#compositeIdxs: ReadonlyArray<TableCompositeIdxObject> = [];
	#initPromise?: Promise<this>;
	#isInitialized = false;
	// #migrations = [];

	readonly #version: number = 1;

	// Intialize to an empty object since it will be filled up in the constructor
	/** Table columns */
	cols: typeof this._type.columns = {} as never;

	constructor(
		public readonly name: TName,
		columnBuilders: TColumnBuilders,
		compositeIdxCb?: TableCompositeIdxCallback<typeof this._type.columns>,
	) {
		let existingPrimaryIdx:
			| {
					name: string;
					type: ColumnTypeEnum;
			  }
			| undefined;

		for (const key in columnBuilders) {
			// biome-ignore lint/style/noNonNullAssertion: <This is bounded and can never be null>
			const column = columnBuilders[key]![ColumnBuilderHelper.Build](key);

			if (column[ColumnHelper.Config].isPrimaryKey) {
				existingPrimaryIdx = {
					name: column.name,
					type: column[ColumnHelper.Type],
				};
			}

			//@ts-expect-error converting column builders to their respective types
			this.cols[key] = column;
		}

		const compositeIdxs =
			compositeIdxCb?.(this.cols, tableCompositeIdxMethodRecord) ?? [];

		// Ensure that a if a composite primary key is created, a non-composite primary key doesn't exist before hand
		if (
			compositeIdxs.some((val) => val.type === "primary") &&
			existingPrimaryIdx
		) {
			throw new DrizzlidbError({
				code: DrizzlidbErrorCodeEnum.SchemaInvalid,
				details: existingPrimaryIdx,
				message:
					"Pre-existing primary key conflicts with composite key creation.",
			});
		}

		this.#compositeIdxs = compositeIdxs;
	}

	async export() {}

	async import() {}

	/** Lazy intialization of a table to storage via the adapter.
	 *
	 * @returns the same table instance
	 */
	async init(adapter: IndexedDbLikeAdapter): Promise<this> {
		if (this.#isInitialized) return this;

		if (this.#initPromise) return this.#initPromise;

		this.#initPromise = new Promise<this>((res, rej) => {
			res(this);
		});

		return this.#initPromise;
	}

	/** Chainable migrations.
	 *
	 * @returns a new table instance
	 */
	migrate(): this {
		return this;
	}
}

export const createTable = <
	const TName extends string,
	const TColumnBuilders extends Record<string, BaseColumnBuilder>,
>(
	name: TName,
	columnBuilders: TColumnBuilders,
	compositeIdxCbs?: TableCompositeIdxCallback<
		MapBuilderRecordToColumns<TColumnBuilders>
	>,
) => new Table<TName, TColumnBuilders>(name, columnBuilders, compositeIdxCbs);
