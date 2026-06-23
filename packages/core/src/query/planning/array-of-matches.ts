import type { StorageTransaction } from "@repo/adapter/base";
import {
	compareAdapterKeys,
	getValueAtKeyPathInObject,
	isValidAdapterKey,
} from "@repo/adapter/shared";
import { DrizzlidbError, DrizzlidbErrorCodeEnum } from "@repo/error";
import { ColumnIndexTypeEnum } from "../../column/shared/enum";
import type { GenericObject } from "../../shared/types/util";
import type {
	EqualityCondition,
	GreaterThanCondition,
	LessThanCondition,
	QueryCondition,
} from "../conditions/where";
import {
	getColumnFromAnyQueryArgColumn,
	getPathFromAnyQueryArgColumn,
} from "../shared/utils";

// todo: add a scoring method for using `getAllKeys` depending on if most of the columsn to query are indexed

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
	const idxTypes = column["~getIdxTypes"](path);

	switch (idxTypes.type) {
		case ColumnIndexTypeEnum.Primary: {
			const value = await table.getAll({
				limit,
				offset,
				range: { only: query.value },
			});

			return value === null ? [value] : [];
		}
		case ColumnIndexTypeEnum.Index:
		case ColumnIndexTypeEnum.MultiEntry:
		case ColumnIndexTypeEnum.Unique: {
			const index = table.index(idxTypes.name);

			const values = await index.getAll({
				limit,
				offset,
				range: { only: query.value },
			});

			return values;
		}
		case ColumnIndexTypeEnum.CompositeIndex:
		case ColumnIndexTypeEnum.CompositePrimary:
		case ColumnIndexTypeEnum.CompositeUnique:
		case ColumnIndexTypeEnum.NA: {
			if (idxTypes.type !== ColumnIndexTypeEnum.NA) {
				const { idxs } = idxTypes;

				// Check if there exists a composite index where this column is the first / leftmost value since `foo` in `[foo, bar]` can be used without including `bar`, unlike `bar` which is useless on its own
				const compositeIdxWhereColumnIsLeftmost = idxs.find(
					(idx) => idx.columns[0]?.column.id === column.id,
				);

				if (compositeIdxWhereColumnIsLeftmost) {
					if (idxTypes.type === ColumnIndexTypeEnum.CompositePrimary) {
						const value = await table.getAll({
							limit,
							offset,
							range: { only: [query.value] },
						});

						return value === null ? [value] : [];
					} else {
						const index = table.index(compositeIdxWhereColumnIsLeftmost.name);

						const values = await index.getAll({
							limit,
							offset,
							range: { only: [query.value] },
						});

						return values;
					}
				}
			}

			// Fallback to full scan
			const matches: GenericObject[] = [];

			for await (const { value: rowValue } of table.scan()) {
				const relevantObjPropVal = rowValue[column.name];
				const comparableValInObj = path
					? getValueAtKeyPathInObject(relevantObjPropVal, path)
					: relevantObjPropVal;

				if (isValidAdapterKey(comparableValInObj)) {
					if (query.eval(comparableValInObj)) matches.push(rowValue);
				} else {
					throw new DrizzlidbError({
						code: DrizzlidbErrorCodeEnum.InternalError,
						message: `Did not find a valid comparable value at path '${path ?? ""}' in data '${relevantObjPropVal}'`,
					});
				}
			}

			return matches;
		}

		default:
			throw DrizzlidbError.fromNever(idxTypes);
	}
};

const getMatchesFromGt: QueryExecutor<GreaterThanCondition> = async ({
	query,
	trx,
	limit,
	offset,
}) => {
	const column = getColumnFromAnyQueryArgColumn(query.columnLike);
	const path = getPathFromAnyQueryArgColumn(query.columnLike);
	const table = trx.table(column.table.name);
	const idxType = column["~getIdxTypes"](path);

	switch (idxType.type) {
		case ColumnIndexTypeEnum.Primary: {
			const value = await table.getAll({
				limit,
				offset,
				range: { gt: { key: query.value, open: !query.inclusive } },
			});

			return value === null ? [value] : [];
		}
		case ColumnIndexTypeEnum.Index:
		case ColumnIndexTypeEnum.MultiEntry:
		case ColumnIndexTypeEnum.Unique: {
			const index = table.index(idxType.name);

			const values = await index.getAll({
				limit,
				offset,
				range: { gt: { key: query.value, open: !query.inclusive } },
			});

			return values;
		}
		case ColumnIndexTypeEnum.CompositeIndex:
		case ColumnIndexTypeEnum.CompositePrimary:
		case ColumnIndexTypeEnum.CompositeUnique:
		case ColumnIndexTypeEnum.NA: {
			if (idxType.type !== ColumnIndexTypeEnum.NA) {
				const { idxs } = idxType;

				// Check if there exists a composite index where this column is the first / leftmost value since `foo` in `[foo, bar]` can be used without including `bar`, unlike `bar` which is useless on its own
				const compositeIdxWhereColumnIsLeftmost = idxs.find(
					(idx) => idx.columns[0]?.column.id === column.id,
				);

				if (compositeIdxWhereColumnIsLeftmost) {
					if (idxType.type === ColumnIndexTypeEnum.CompositePrimary) {
						const value = await table.getAll({
							limit,
							offset,
							range: { gt: { key: [query.value], open: !query.inclusive } },
						});

						return value === null ? [value] : [];
					} else {
						const index = table.index(compositeIdxWhereColumnIsLeftmost.name);

						const values = await index.getAll({
							limit,
							offset,
							range: { gt: { key: [query.value], open: !query.inclusive } },
						});

						return values;
					}
				}
			}

			// Fallback to full scan
			const matches: GenericObject[] = [];

			for await (const { value: rowValue } of table.scan()) {
				const relevantObjPropVal = rowValue[column.name];
				const comparableValInObj = path
					? getValueAtKeyPathInObject(relevantObjPropVal, path)
					: relevantObjPropVal;

				if (isValidAdapterKey(comparableValInObj)) {
					if (query.eval(comparableValInObj)) matches.push(rowValue);
				} else {
					throw new DrizzlidbError({
						code: DrizzlidbErrorCodeEnum.InternalError,
						message: `Did not find a valid comparable value at path '${path ?? ""}' in data '${relevantObjPropVal}'`,
					});
				}
			}

			return matches;
		}

		default:
			throw DrizzlidbError.fromNever(idxType);
	}
};

const getMatchesFromLt: QueryExecutor<LessThanCondition> = async ({
	query,
	trx,
	limit,
	offset,
}) => {
	const column = getColumnFromAnyQueryArgColumn(query.columnLike);
	const path = getPathFromAnyQueryArgColumn(query.columnLike);
	const table = trx.table(column.table.name);
	const idxType = column["~getIdxTypes"](path);

	switch (idxType.type) {
		case ColumnIndexTypeEnum.Primary: {
			const value = await table.getAll({
				limit,
				offset,
				range: { lt: { key: query.value, open: !query.inclusive } },
			});

			return value === null ? [value] : [];
		}
		case ColumnIndexTypeEnum.Index:
		case ColumnIndexTypeEnum.MultiEntry:
		case ColumnIndexTypeEnum.Unique: {
			const index = table.index(idxType.name);

			const values = await index.getAll({
				limit,
				offset,
				range: { lt: { key: query.value, open: !query.inclusive } },
			});

			return values;
		}
		case ColumnIndexTypeEnum.CompositeIndex:
		case ColumnIndexTypeEnum.CompositePrimary:
		case ColumnIndexTypeEnum.CompositeUnique:
		case ColumnIndexTypeEnum.NA: {
			if (idxType.type !== ColumnIndexTypeEnum.NA) {
				const { idxs } = idxType;

				// Check if there exists a composite index where this column is the first / leftmost value since `foo` in `[foo, bar]` can be used without including `bar`, unlike `bar` which is useless on its own
				const compositeIdxWhereColumnIsLeftmost = idxs.find(
					(idx) => idx.columns[0]?.column.id === column.id,
				);

				if (compositeIdxWhereColumnIsLeftmost) {
					if (idxType.type === ColumnIndexTypeEnum.CompositePrimary) {
						const value = await table.getAll({
							limit,
							offset,
							range: { lt: { key: [query.value], open: !query.inclusive } },
						});

						return value === null ? [value] : [];
					} else {
						const index = table.index(compositeIdxWhereColumnIsLeftmost.name);

						const values = await index.getAll({
							limit,
							offset,
							range: { lt: { key: [query.value], open: !query.inclusive } },
						});

						return values;
					}
				}
			}

			// Fallback to full scan
			const matches: GenericObject[] = [];

			for await (const { value: rowValue } of table.scan()) {
				const relevantObjPropVal = rowValue[column.name];
				const comparableValInObj = path
					? getValueAtKeyPathInObject(relevantObjPropVal, path)
					: relevantObjPropVal;

				if (isValidAdapterKey(comparableValInObj)) {
					if (query.eval(comparableValInObj)) matches.push(rowValue);
				} else {
					throw new DrizzlidbError({
						code: DrizzlidbErrorCodeEnum.InternalError,
						message: `Did not find a valid comparable value at path '${path ?? ""}' in data '${relevantObjPropVal}'`,
					});
				}
			}

			return matches;
		}

		default:
			throw DrizzlidbError.fromNever(idxType);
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
			break;
		case "eq":
			return getMatchesFromEq({ limit, offset, query, trx });
		case "gt":
			return getMatchesFromGt({ limit, offset, query, trx });
		case "lt":
			return getMatchesFromLt({ limit, offset, query, trx });
		case "inArray":
		case "like":
		case "range":
		case "isNull":
		case "not":
			return [];
		default:
			throw DrizzlidbError.fromNever(query);
	}
};
