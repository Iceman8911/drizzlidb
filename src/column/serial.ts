import { DrizzlidbError, DrizzlidbErrorCodeEnum } from "@/error";
import { ColumnTypeEnum } from "@/shared/column";
import type { Table } from "@/table";
import type { Satisfies } from "../shared/types/util";
import { Column, ColumnBuilder } from "./base";
import type { ColumnConfig } from "./shared/types/column-config";
import type { ColumnState } from "./shared/types/column-shape";

interface SerialColumnState extends ColumnState {}

interface SerialColumnConfig extends ColumnConfig {}

const getSerialColumnBuilderError = (method: (...args: never) => unknown) =>
	new DrizzlidbError({
		code: DrizzlidbErrorCodeEnum.InvalidSchema,
		message: `Calling '.${method.name}()' on a serial column builder is unsupported`,
	});

export class SerialColumnBuilder<
	const TState extends SerialColumnState = SerialColumnState,
> extends ColumnBuilder<TState> {
	declare readonly "~state": TState;
	override readonly "~cfg": SerialColumnConfig = {
		validators: [Number.isInteger],
	};
	readonly "~column": SerialColumn<string, string, TState>;

	/** Unsupported by serial column builders */
	override brand(): never {
		throw getSerialColumnBuilderError(this.brand);
	}

	/** Unsupported by serial column builders */
	override computed(): never {
		throw getSerialColumnBuilderError(this.computed);
	}

	/** Unsupported by serial column builders */
	override default(): never {
		throw getSerialColumnBuilderError(this.default);
	}

	/** Unsupported by serial column builders */
	override nullable(): never {
		throw getSerialColumnBuilderError(this.nullable);
	}

	/** Unsupported by serial column builders */
	override update(): never {
		throw getSerialColumnBuilderError(this.update);
	}

	"~build"<
		TSelf extends SerialColumnBuilder,
		const TTableName extends string,
		TKey extends string,
	>(
		this: TSelf,
		table: Table<TTableName>,
		key: TKey,
	): SerialColumn<TTableName, TKey, TSelf["~state"]> {
		return new SerialColumn<TTableName, TKey, TSelf["~state"]>(
			table,
			key,
			this["~cfg"],
		);
	}
}

type SerialColumnDefaultState = Satisfies<
	{
		isIndexable: true;
		inputType: number;
		outputType: number;
		insertMode: "optional";
		isNullable: false;
		updateMode: "optional";
	},
	SerialColumnState
>;

export class SerialColumn<
	const TTableName extends string = string,
	TName extends string = string,
	TState extends SerialColumnState = SerialColumnState,
> extends Column<TTableName, TName, TState> {
	declare "~builder": SerialColumnBuilder<TState>;
	override "~cfg": SerialColumnConfig;
	readonly "~type" = ColumnTypeEnum.Serial;

	constructor(table: Table, name: TName, config: SerialColumnConfig) {
		super(table, name, config);
		this["~cfg"] = config;
	}
}

/** Denotes an integer-only column that is intended to serve as an auto-incrementing primary key.
 *
 * NOTE: The mere presence of this builder does not create a primary key, you have to declare that constraint on the table as a primary key e.g `(columns, { pk }) => [pk("id_primary_key").on(columns.id)]`
 */
export const serial = (): SerialColumnBuilder<SerialColumnDefaultState> =>
	new SerialColumnBuilder();
