import type { StorageIndex, StorageTable } from "@/adapter/base";
import {
	type AdapterValidKey,
	dedupeSortableValues,
	getDifferenceOfSortableValues,
	getIdFromAdapterKey,
	getValueAtKeyPathInObject,
	isValidAdapterKey,
} from "@/adapter/shared";
import { DrizzlidbError, DrizzlidbErrorCodeEnum } from "@/error";
import { ColumnIndexTypeEnum } from "../../column/shared/enum";
import type { GenericObject } from "../../shared/types/util";
import { isNotUndefined } from "../../shared/util";
import type { Table } from "../../table";
import type {
	AndCondition,
	EqualityCondition,
	FullyBoundedRangeCondition,
	GreaterThanCondition,
	InArrayCondition,
	IsNullCondition,
	LessThanCondition,
	LikeCondition,
	LogicalComparisonCondition,
	NotCondition,
	OrCondition,
	QueryCondition,
	ValueComparisonCondition,
} from "../conditions/where";
import {
	getColumnFromAnyQueryArgColumn,
	getPathFromAnyQueryArgColumn,
} from "../shared/utils";
import { resolveComputedTableColumns } from "./shared/computed";
import { getNarrowestCondition } from "./shared/narrow-condition-scoring";
import type {
	CreateValueComparisonConditionExecutorCtx,
	QueryExecutor,
} from "./shared/types";

// todo: add a scoring method for using `getAllKeys` depending on if most of the columsn to query are indexed

type GenericObjectArray = ReadonlyArray<GenericObject>;

const getInvalidComparableValueError = (
	obj: unknown,
	path: string | undefined,
) =>
	new DrizzlidbError({
		code: DrizzlidbErrorCodeEnum.InternalError,
		message: `Did not find a valid comparable value at path '${path ?? ""}' in data '${obj}'`,
	});

const getShouldHaveNormalizedAwayError = (
	condition: LogicalComparisonCondition | NotCondition,
) =>
	new DrizzlidbError({
		code: DrizzlidbErrorCodeEnum.InternalError,
		message: `"${condition.type}" should've been normalized away. Got '${condition.id}'`,
	});

/** Since the algo is pretty much the same (the only notable difference being in `query.eval()` but that's abstracted away), why not share it? */
const valueComparisonConditionFullScanHandler: CreateValueComparisonConditionExecutorCtx<
	ValueComparisonCondition,
	GenericObjectArray
>["onFullScan"] = async ({ column, limit, offset, path, query, table }) => {
	const matches: GenericObject[] = [];

	for await (const { value: rowValue } of table.scan({ limit, offset })) {
		const resolvedObj = resolveComputedTableColumns(rowValue, column.table);
		const relevantObjPropVal = resolvedObj[column.name];
		const comparableValInObj = path
			? getValueAtKeyPathInObject(relevantObjPropVal, path)
			: relevantObjPropVal;

		if (isValidAdapterKey(comparableValInObj)) {
			if (query.eval(comparableValInObj)) matches.push(rowValue);
		} else {
			throw getInvalidComparableValueError(relevantObjPropVal, path);
		}
	}

	return matches;
};

const createValueComparisonConditionExecutor =
	<TCondition extends ValueComparisonCondition>({
		onCompositeIdx,
		onCompositePrimary,
		onFullScan,
		onIdx,
		onPrimary,
	}: CreateValueComparisonConditionExecutorCtx<
		TCondition,
		GenericObjectArray
	>): QueryExecutor<TCondition, GenericObjectArray> =>
	async ({ query, trx, limit, offset }) => {
		const column = getColumnFromAnyQueryArgColumn(query.columnLike_);
		const path = getPathFromAnyQueryArgColumn(query.columnLike_);
		const table = trx.table(column.table.name);
		const idxType = column["~getQueryableIdx"](path);

		if (!idxType)
			return onFullScan({ column, limit, offset, path, query, table });

		switch (idxType.type) {
			case ColumnIndexTypeEnum.Primary:
				return onPrimary({ column, limit, offset, path, query, table });
			case ColumnIndexTypeEnum.Index:
			case ColumnIndexTypeEnum.MultiEntry:
			case ColumnIndexTypeEnum.Unique:
				return onIdx({
					column,
					idxName: idxType.name,
					limit,
					offset,
					path,
					query,
					table,
				});
			case ColumnIndexTypeEnum.CompositePrimary:
				return onCompositePrimary({
					column,
					limit,
					offset,
					path,
					query,
					table,
				});
			case ColumnIndexTypeEnum.CompositeIndex:
			case ColumnIndexTypeEnum.CompositeUnique:
				return onCompositeIdx({
					column,
					// biome-ignore lint/style/noNonNullAssertion: <This should not occur if `column["~getQueryableIdx"]()` filters it properly, since it will put the composite index with this column the the leftmost one. But this is here so TS is happy>
					idxName: idxType.idxs[0]!.name,
					limit,
					offset,
					path,
					query,
					table,
				});

			default:
				throw DrizzlidbError.fromNever(idxType);
		}
	};

const getMatchesFromEq =
	createValueComparisonConditionExecutor<EqualityCondition>({
		async onCompositeIdx({ idxName, limit, offset, query, table }) {
			const index = table.index(idxName);

			const values = await index.getAll({
				limit,
				offset,
				range: { only: [query.value_] },
			});

			return values;
		},
		onCompositePrimary: ({ limit, offset, query, table }) =>
			table.getAll({
				limit,
				offset,
				range: { only: [query.value_] },
			}),
		onFullScan: valueComparisonConditionFullScanHandler,
		async onIdx({ idxName, query, table, limit, offset }) {
			const index = table.index(idxName);

			const values = await index.getAll({
				limit,
				offset,
				range: { only: query.value_ },
			});

			return values;
		},
		onPrimary: ({ query, table, limit, offset }) =>
			table.getAll({
				limit,
				offset,
				range: { only: query.value_ },
			}),
	});

const getMatchesFromGt =
	createValueComparisonConditionExecutor<GreaterThanCondition>({
		async onCompositeIdx({ idxName, limit, offset, query, table }) {
			const index = table.index(idxName);

			const values = await index.getAll({
				limit,
				offset,
				range: { gt: { key: [query.value_], open: !query.inclusive_ } },
			});

			return values;
		},
		onCompositePrimary: ({ limit, offset, query, table }) =>
			table.getAll({
				limit,
				offset,
				range: { gt: { key: [query.value_], open: !query.inclusive_ } },
			}),
		onFullScan: valueComparisonConditionFullScanHandler,
		async onIdx({ idxName, query, table, limit, offset }) {
			const index = table.index(idxName);

			const values = await index.getAll({
				limit,
				offset,
				range: { gt: { key: query.value_, open: !query.inclusive_ } },
			});

			return values;
		},
		onPrimary: ({ query, table, limit, offset }) =>
			table.getAll({
				limit,
				offset,
				range: { gt: { key: query.value_, open: !query.inclusive_ } },
			}),
	});

const getMatchesFromLt =
	createValueComparisonConditionExecutor<LessThanCondition>({
		async onCompositeIdx({ idxName, limit, offset, query, table }) {
			const index = table.index(idxName);

			const values = await index.getAll({
				limit,
				offset,
				range: { lt: { key: [query.value_], open: !query.inclusive_ } },
			});

			return values;
		},
		onCompositePrimary: ({ limit, offset, query, table }) =>
			table.getAll({
				limit,
				offset,
				range: { lt: { key: [query.value_], open: !query.inclusive_ } },
			}),
		onFullScan: valueComparisonConditionFullScanHandler,
		async onIdx({ idxName, query, table, limit, offset }) {
			const index = table.index(idxName);

			const values = await index.getAll({
				limit,
				offset,
				range: { lt: { key: query.value_, open: !query.inclusive_ } },
			});

			return values;
		},
		onPrimary: ({ query, table, limit, offset }) =>
			table.getAll({
				limit,
				offset,
				range: { lt: { key: query.value_, open: !query.inclusive_ } },
			}),
	});

const getMatchesFromRange =
	createValueComparisonConditionExecutor<FullyBoundedRangeCondition>({
		async onCompositeIdx({
			idxName,
			limit,
			offset,
			query: { max_, min_ },
			table,
		}) {
			const index = table.index(idxName);

			const values = await index.getAll({
				limit,
				offset,
				range: {
					gt: { key: [min_.value_], open: !min_.inclusive_ },
					lt: { key: [max_.value_], open: !max_.inclusive_ },
				},
			});

			return values;
		},
		onCompositePrimary: ({ limit, offset, query: { max_, min_ }, table }) =>
			table.getAll({
				limit,
				offset,
				range: {
					gt: { key: [min_.value_], open: !min_.inclusive_ },
					lt: { key: [max_.value_], open: !max_.inclusive_ },
				},
			}),
		onFullScan: valueComparisonConditionFullScanHandler,
		async onIdx({ idxName, query: { max_, min_ }, table, limit, offset }) {
			const index = table.index(idxName);

			const values = await index.getAll({
				limit,
				offset,
				range: {
					gt: { key: min_.value_, open: !min_.inclusive_ },
					lt: { key: max_.value_, open: !max_.inclusive_ },
				},
			});

			return values;
		},
		onPrimary: ({ query: { max_, min_ }, table, limit, offset }) =>
			table.getAll({
				limit,
				offset,
				range: {
					gt: { key: min_.value_, open: !min_.inclusive_ },
					lt: { key: max_.value_, open: !max_.inclusive_ },
				},
			}),
	});

interface ApplyLimitAndOffsetToResultCtx {
	/** This should ideally just be ReadonlyArray<GenericObject> but i didn't feel like casting the results of `getMany()` */
	arr: ReadonlyArray<GenericObject | undefined>;
	limit: number | undefined;
	offset: number | undefined;
}
const applyLimitAndOffset = ({
	arr,
	limit,
	offset,
}: ApplyLimitAndOffsetToResultCtx): GenericObjectArray => {
	if (!isNotUndefined(offset) && !isNotUndefined(limit))
		return arr as GenericObjectArray;

	const newArr: GenericObject[] = [];

	for (let i = 0; i < arr.length; i++) {
		if (i < (offset ?? 0)) continue;

		if (newArr.length === (limit ?? Infinity)) break;

		const val = arr[i];

		if (val) newArr.push(val);
	}

	return newArr;
};

interface InArrayConditionHandlerCtx {
	getAllKeys: () => Promise<ReadonlyArray<AdapterValidKey>>;
	getMany: (StorageIndex | StorageTable)["getMany"];
	limit: number | undefined;
	matchedKeysPromise: Promise<ReadonlyArray<AdapterValidKey>>;
	negated: boolean;
	offset: number | undefined;
}

const inArrayConditionHandler = async ({
	limit,
	negated,
	offset,
	getAllKeys,
	getMany,
	matchedKeysPromise,
}: InArrayConditionHandlerCtx): Promise<GenericObjectArray> => {
	if (negated) {
		const allKeysPromise = getAllKeys();

		const [allKeys, flattenedMatches] = await Promise.all([
			allKeysPromise,
			matchedKeysPromise,
		]);

		const allOtherKeys = getDifferenceOfSortableValues(
			allKeys,
			flattenedMatches,
		);

		return getMany(allOtherKeys).then((arr) =>
			applyLimitAndOffset({ arr, limit, offset }),
		);
	} else {
		return matchedKeysPromise
			.then(dedupeSortableValues)
			.then((arr) => getMany(...arr))
			.then((arr) => applyLimitAndOffset({ arr, limit, offset }));
	}
};

const getMatchesFromInArray =
	createValueComparisonConditionExecutor<InArrayCondition>({
		onCompositeIdx({
			idxName,
			limit,
			offset,
			query: { value_: comparisonValues, negated: negated_ },
			table,
		}) {
			const index = table.index(idxName);

			const matchedKeysPromise = Promise.all(
				comparisonValues.map((val) =>
					index.getAllKeys({ range: { only: [val] } }),
				),
			).then((arr) => arr.flat());

			return inArrayConditionHandler({
				getAllKeys: index.getAllKeys.bind(index),
				getMany: index.getMany.bind(index),
				limit,
				matchedKeysPromise,
				negated: negated_,
				offset,
			});
		},
		onCompositePrimary: ({
			limit,
			offset,
			query: { value_: comparisonValues, negated: negated_ },
			table,
		}) => {
			const matchedKeysPromise = Promise.all(
				comparisonValues.map((val) =>
					table.getAllKeys({ range: { only: [val] } }),
				),
			).then((arr) => arr.flat());

			return inArrayConditionHandler({
				getAllKeys: table.getAllKeys.bind(table),
				getMany: table.getMany.bind(table),
				limit,
				matchedKeysPromise,
				negated: negated_,
				offset,
			});
		},
		onFullScan: valueComparisonConditionFullScanHandler,
		onIdx({
			idxName,
			query: { value_: comparisonValues, negated: negated_ },
			table,
			limit,
			offset,
		}) {
			const index = table.index(idxName);

			const matchedKeysPromise = Promise.all(
				comparisonValues.map((val) =>
					index.getAllKeys({ range: { only: val } }),
				),
			).then((arr) => arr.flat());

			return inArrayConditionHandler({
				getAllKeys: index.getAllKeys.bind(index),
				getMany: index.getMany.bind(index),
				limit,
				matchedKeysPromise,
				negated: negated_,
				offset,
			});
		},
		onPrimary: ({
			query: { value_: comparisonValues, negated: negated_ },
			table,
			limit,
			offset,
		}) => {
			const matchedKeysPromise = Promise.all(
				comparisonValues.map((val) =>
					table.getAllKeys({ range: { only: val } }),
				),
			).then((arr) => arr.flat());

			return inArrayConditionHandler({
				getAllKeys: table.getAllKeys.bind(table),
				getMany: table.getMany.bind(table),
				limit,
				matchedKeysPromise,
				negated: negated_,
				offset,
			});
		},
	});

// Regex means full scan :p
const getMatchesFromLike =
	createValueComparisonConditionExecutor<LikeCondition>({
		onCompositeIdx: valueComparisonConditionFullScanHandler,
		onCompositePrimary: valueComparisonConditionFullScanHandler,
		onFullScan: valueComparisonConditionFullScanHandler,
		onIdx: valueComparisonConditionFullScanHandler,
		onPrimary: valueComparisonConditionFullScanHandler,
	});

// Null means full scan :p. At least until I add queryable metadata
const getMatchesFromIsNull =
	createValueComparisonConditionExecutor<IsNullCondition>({
		onCompositeIdx: valueComparisonConditionFullScanHandler,
		onCompositePrimary: valueComparisonConditionFullScanHandler,
		onFullScan: valueComparisonConditionFullScanHandler,
		onIdx: valueComparisonConditionFullScanHandler,
		onPrimary: valueComparisonConditionFullScanHandler,
	});

const doesObjectFulfillValueComparisonCondition = (
	obj: GenericObject,
	condition: ValueComparisonCondition,
): boolean => {
	const { columnLike_ } = condition;

	const column = getColumnFromAnyQueryArgColumn(columnLike_);
	const path = getPathFromAnyQueryArgColumn(columnLike_);

	const relevantObjPropVal = obj[column.name];

	const valueInObjToCompare = path
		? getValueAtKeyPathInObject(relevantObjPropVal, path)
		: relevantObjPropVal;

	if (isValidAdapterKey(valueInObjToCompare))
		return condition.eval(valueInObjToCompare);
	else throw getInvalidComparableValueError(relevantObjPropVal, path);
};

/** Assumes the parent caller is `and` */
const doesObjectFulfillConditions = (
	obj: GenericObject,
	conditions: Iterable<QueryCondition>,
): boolean => {
	for (const condition of conditions) {
		switch (condition.type) {
			case "eq":
			case "gt":
			case "lt":
			case "inArray":
			case "like":
			case "range":
			case "isNull": {
				const didSucceed = doesObjectFulfillValueComparisonCondition(
					obj,
					condition,
				);

				if (!didSucceed) return false;

				break;
			}
			case "and":
			case "not":
				throw getShouldHaveNormalizedAwayError(condition);
			case "or": {
				for (const subConditionInOr of condition.conditions_.values()) {
					switch (subConditionInOr.type) {
						case "eq":
						case "gt":
						case "lt":
						case "inArray":
						case "like":
						case "range":
						case "isNull": {
							const didSatisfy = doesObjectFulfillValueComparisonCondition(
								obj,
								subConditionInOr,
							);

							if (didSatisfy) return true;
							break;
						}
						case "and": {
							const didSatisfy = doesObjectFulfillConditions(
								obj,
								subConditionInOr.conditions_.values(),
							);

							if (didSatisfy) return true;
							break;
						}
						case "or":
						case "not":
							throw getShouldHaveNormalizedAwayError(subConditionInOr);
					}
				}

				return false;
			}
		}
	}

	return true;
};

const getMatchesFromAnd: QueryExecutor<
	AndCondition,
	GenericObjectArray
> = async ({ limit, offset, query: andCondition, trx }) => {
	const narrowestCondition = getNarrowestCondition(andCondition);
	const otherConditions: QueryCondition[] = [];

	for (const [id, condition] of andCondition.conditions_) {
		if (id !== narrowestCondition.id) otherConditions.push(condition);
	}

	const narrowestConditionResult = await getArrayOfMatchesFromQuery({
		query: narrowestCondition,
		trx,
	});

	const filteredResult = narrowestConditionResult.filter((obj) =>
		doesObjectFulfillConditions(obj, otherConditions),
	);

	return applyLimitAndOffset({ arr: filteredResult, limit, offset });
};

const dedupeRowsByPk = (
	rows: GenericObjectArray,
	pkKeyPaths: readonly [string, ...string[]],
): GenericObjectArray => {
	const seen = new Set<string>();
	const out: GenericObject[] = [];

	for (const row of rows) {
		const pkData =
			pkKeyPaths.length === 1
				? getValueAtKeyPathInObject(row, pkKeyPaths[0])
				: pkKeyPaths.map((p) => getValueAtKeyPathInObject(row, p));

		if (!isValidAdapterKey(pkData))
			throw getInvalidComparableValueError(pkData, pkKeyPaths.join(", "));

		const id = getIdFromAdapterKey(pkData);

		if (!seen.has(id)) {
			seen.add(id);
			out.push(row);
		}
	}

	return out;
};

const resolveTableFromConditions = (conds: Iterable<QueryCondition>): Table => {
	for (const c of conds) {
		switch (c.type) {
			case "eq":
			case "gt":
			case "lt":
			case "inArray":
			case "like":
			case "range":
			case "isNull":
				return getColumnFromAnyQueryArgColumn(c.columnLike_).table;
			case "and":
			case "or":
				return resolveTableFromConditions(c.conditions_.values());
			case "not":
				// `or` is flattened by the normalizer; `not` shouldn't exist
				break;
			default:
				throw DrizzlidbError.fromNever(c);
		}
	}

	throw new DrizzlidbError({
		code: DrizzlidbErrorCodeEnum.InternalError,
		message: `Could not find a value comparison condition in '${[...conds].map((cond) => cond.id).join(", ")}'`,
	});
};

const getMatchesFromOr: QueryExecutor<
	OrCondition,
	GenericObjectArray
> = async ({ query, trx, limit, offset }) => {
	const allMatchesPromises: Promise<GenericObjectArray>[] = [];
	const pkKeyPaths = resolveTableFromConditions(query.conditions_.values())[
		"~getPkKeyPaths"
	]();

	for (const condition of query.conditions_.values()) {
		allMatchesPromises.push(
			getArrayOfMatchesFromQuery({ query: condition, trx }),
		);
	}

	const allMatches = await Promise.all(allMatchesPromises)
		.then((arr) => arr.flat())
		.then((arr) => dedupeRowsByPk(arr, pkKeyPaths));

	return applyLimitAndOffset({ arr: allMatches, limit, offset });
};

export const getArrayOfMatchesFromQuery: QueryExecutor<
	QueryCondition,
	GenericObjectArray
> = async ({ query, trx, limit, offset }) => {
	switch (query.type) {
		case "eq":
			return getMatchesFromEq({ limit, offset, query, trx });
		case "gt":
			return getMatchesFromGt({ limit, offset, query, trx });
		case "lt":
			return getMatchesFromLt({ limit, offset, query, trx });
		case "range":
			return getMatchesFromRange({ limit, offset, query, trx });
		case "inArray":
			return getMatchesFromInArray({ limit, offset, query, trx });
		case "like":
			return getMatchesFromLike({ limit, offset, query, trx });
		case "isNull":
			return getMatchesFromIsNull({ limit, offset, query, trx });
		case "and":
			return getMatchesFromAnd({ limit, offset, query, trx });
		case "or":
			return getMatchesFromOr({ limit, offset, query, trx });
		case "not":
			throw getShouldHaveNormalizedAwayError(query);
		default:
			throw DrizzlidbError.fromNever(query);
	}
};
