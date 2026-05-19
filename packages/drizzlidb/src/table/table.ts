/** biome-ignore-all lint/complexity/noBannedTypes: <Generics stuff> */
import type { Simplify, UnionToIntersection } from "type-fest";
import type { BaseColumn, BaseColumnBuilder } from "../column/base";
import { ColumnBuilderHelper } from "../column/shared/column-builder-helpers";
import { ColumnHelper } from "../column/shared/column-helpers";
import type { ColumnTypeEnum } from "../shared/column";
import { DrizzlidbError, DrizzlidbErrorCodeEnum } from "../shared/error";
import type { AdapterNS } from "../adapter/base";
import {
	makeTableCompositeIdxMethods,
	type TableCompositeIdxCallback,
	type TableCompositeIdxObject,
} from "./composite-index-callback";
import {
	TableMigrationBuilder,
	TableMigrationBuilderBuildKey,
	type TableMigrationColumnsAddedOrDropped,
} from "./migrator";
import type {
	MapBuilderRecordToColumns,
	TableColumnBuilderRecord,
	TableColumnRecord,
} from "./shared/column";

type InferTablePayload<
	TColumns extends TableColumnRecord,
	TMode extends keyof BaseColumn["$infer"],
> = Simplify<UnionToIntersection<TColumns[keyof TColumns]["$infer"][TMode]>>;

// TODO: retun a typescript error if more than 1 column is set to a primary key
// TODO: Support compound indexes
// TODO: Support sharding (i.e. `users` will be stored as `users_1`, `users_2`, etc)
export class Table<
	const TName extends string,
	const TColumns extends Record<string, BaseColumnBuilder>,
> {
	/** Compile-time only property to prevent repeating unnecessarily, since types can't really be declared directly in a class body */
	declare _type: Table<TName, TColumns>;

	readonly #version: number = 1;

	constructor(
		public readonly name: TName,
		public readonly columns: TColumns,
	) {}

	async export() {}

	async import() {}

	/** Lazy intialization of a table.
	 *
	 * @returns the same table instance
	 */
	async init(adapter: AdapterNS): Promise<this> {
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
	migrate(): typeof this._type {
		return this;
	}
}

const a = new Table("Bob", {});
