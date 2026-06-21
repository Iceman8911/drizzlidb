import type { StorageTransaction } from "@repo/adapter/base";
import type { GenericObject } from "../../shared/types/util";
import type { EqualityCondition, QueryCondition } from "../conditions/where";
import { DrizzlidbError } from "@repo/error";
import {
	getColumnFromAnyQueryArgColumn,
	getPathFromAnyQueryArgColumn,
} from "../shared/utils";
import { ColumnIndexTypeEnum } from "../../column/shared/enum";
// todo: add a scoring emthod for using `getAllKeys` depending on if most of the columsn to query are indexed

type QueryExecutor<TCondition extends QueryCondition = QueryCondition> = (ctx: {
	limit?: number;
	offset?: number;
	query: TCondition;
	trx: StorageTransaction;
}) => Promise<ReadonlyArray<GenericObject>>;

const getMatchesFromEq: QueryExecutor<EqualityCondition> = async ({
	query,
	trx,
	limit,
	offset,
}) => {
	const column = getColumnFromAnyQueryArgColumn(query.columnLike);
	const path = getPathFromAnyQueryArgColumn(query.columnLike);
	const table = trx.table(column.table.name);
	const { idxType } = column;

	switch (idxType.type) {
		case ColumnIndexTypeEnum.Primary: {
			// Primary keys are unique so at most one would exist under equality constraints
			const value = await table.get(query.value);

			return value === null ? [value] : [];
		}
		case ColumnIndexTypeEnum.Index: {
			const index = table.index(idxType.name);

			const values = await index.getAll({ range: { only: query.value } });

			return values;
		}
	}
};

export const getArrayOfMatchesFromQuery: QueryExecutor = async ({
	query,
	trx,
	limit,
	offset,
}) => {
	switch (query.type) {
		case "and":
		case "or":
		case "eq":
		case "gt":
		case "lt":
		case "inArray":
		case "like":
		case "range":
		case "not":
			return [];
		default:
			throw DrizzlidbError.fromNever(query);
	}
};
