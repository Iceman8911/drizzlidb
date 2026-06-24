import { DrizzlidbError, DrizzlidbErrorCodeEnum } from "@repo/error";
import type { BaseColumn } from "../../../column/base";
import type { GenericObject } from "../../../shared/types/util";
import { isNotUndefined } from "../../../shared/util";
import type { Table } from "../../../table";

interface ResolveColumnComputationCtx {
	column: BaseColumn;
	obj: Readonly<GenericObject>;
	table: Table;
}

/** Returns a new obj containing the original props + the resolved computed one */
const resolveColumnComputation = ({
	column,
	obj,
	table,
}: ResolveColumnComputationCtx): GenericObject => {
	const { computation } = column["~cfg"];

	if (!computation)
		throw new DrizzlidbError({
			code: DrizzlidbErrorCodeEnum.InternalError,
			message: `Column '${column.name}' must be a computed column`,
		});

	const { cb, deps } = computation();

	// Get the values of the deps from `obj`
	const resolvedDeps = deps.map((dep) => {
		let objToCheck = obj;

		// Dependency is also another computed column
		if (dep["~cfg"].computation) {
			// If this ends up in an infinite recursion, blame the user :p
			objToCheck = resolveColumnComputation({ column: dep, obj, table });
		}

		const val = objToCheck[dep.name];

		if (!isNotUndefined(val) || dep.table.name !== table.name)
			throw new DrizzlidbError({
				code: DrizzlidbErrorCodeEnum.InvalidSchema,
				message: `Dependency '${dep.name}' is not valid. It either doesn't exist in the raw adapter payload or is from another table besides '${table.name}'`,
			});

		return val;
	});

	//@ts-expect-error Type issue
	const computedValue = cb(...resolvedDeps);

	return { ...obj, [column.name]: computedValue };
};

/**
 *
 * @param obj an object that must be the result of fetching data from the adapter that the given `table` represents
 * @param table the table structure that defines the shape of `obj`
 */
export const resolveComputedTableColumns = (
	obj: GenericObject,
	table: Table,
): GenericObject => {
	// Filter out computed columns if they exist. Also use the opportunity to ensure the rest of the object's props are present.
	const computedColumns: BaseColumn[] = [];
	for (const key in table.cols) {
		// biome-ignore lint/style/noNonNullAssertion: <for loop>
		const column = table.cols[key]!;

		if (column["~cfg"].computation) {
			// If the key is in the object, it should have alreaby been resolved so we can cut down work
			if (!(key in obj)) computedColumns.push(column);
		} else {
			if (!(key in obj)) {
				throw new DrizzlidbError({
					code: DrizzlidbErrorCodeEnum.InternalError,
					message: `Missing prop '${key}' in data object. It only has keys '${Object.keys(obj).join(", ")}'`,
				});
			}
		}
	}

	let computedObj: GenericObject = obj;

	// Evaluate the computations
	for (const column of computedColumns) {
		computedObj = resolveColumnComputation({ column, obj: computedObj, table });
	}

	return { ...obj, ...computedObj };
};
