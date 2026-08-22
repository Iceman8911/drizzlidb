import type { AdapterCompatibleValue } from "@/adapter/shared";
import type { Satisfies } from "../../../shared/types/util";

/** Type-level state for computing the column's eventual select / update / insert type */
export interface ColumnState {
	/** The shape of data passed in via inserts or updated. */
	inputType: unknown;

	/** Whether the column must be included, can optionally be included, or is barred from the insert type. */
	insertMode: "required" | "optional" | "absent";

	/** Whether or not this column can be used in indexes */
	isIndexable: boolean;

	/** Whether `null` can be stored instead of the original data type. */
	isNullable: boolean;

	/** The shape of data returned via selects. */
	outputType: unknown;

	/** Whether the column must be included, can optionally be included, or is barred from the update type. */
	updateMode: "optional" | "absent";
}

export type ColumnDefaultState = Satisfies<
	{
		inputType: unknown;
		outputType: AdapterCompatibleValue;
		isIndexable: true;
		insertMode: "required";
		updateMode: "optional";
		isNullable: false;
	},
	ColumnState
>;
