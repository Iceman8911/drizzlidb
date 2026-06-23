import type { StorageIndex, StorageTable } from "@repo/adapter/base";
import {
	type AdapterValidKey,
	dedupeAdapterKeys,
	getDifferenceOfAdapterKeys,
	getValueAtKeyPathInObject,
	isValidAdapterKey,
} from "@repo/adapter/shared";
import { DrizzlidbError, DrizzlidbErrorCodeEnum } from "@repo/error";
import { ColumnIndexTypeEnum } from "../../column/shared/enum";
import type { GenericObject } from "../../shared/types/util";
import type {
	EqualityCondition,
	FullyBoundedRangeCondition,
	GreaterThanCondition,
	InArrayCondition,
	LessThanCondition,
	ValueComparisonCondition,
} from "../conditions/where";
import {
	getColumnFromAnyQueryArgColumn,
	getPathFromAnyQueryArgColumn,
} from "../shared/utils";
import type {
	CreateValueComparisonConditionExecutorCtx,
	QueryExecutor,
} from "./shared/util";

// todo: add a scoring method for using `getAllKeys` depending on if most of the columsn to query are indexed

type GenericObjectArray = ReadonlyArray<GenericObject>;

/** Since the algo is pretty much the same (the only notable difference being in `query.eval()` but that's abstracted away), why not share it? */
const valueComparisonConditionFullScanHandler: CreateValueComparisonConditionExecutorCtx<
	ValueComparisonCondition,
	GenericObjectArray
>["onFullScan"] = async ({ column, limit, offset, path, query, table }) => {
	const matches: GenericObject[] = [];

	for await (const { value: rowValue } of table.scan({ limit, offset })) {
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
		const column = getColumnFromAnyQueryArgColumn(query.columnLike);
		const path = getPathFromAnyQueryArgColumn(query.columnLike);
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
				range: { only: [query.value] },
			});

			return values;
		},
		onCompositePrimary: ({ limit, offset, query, table }) =>
			table.getAll({
				limit,
				offset,
				range: { only: [query.value] },
			}),
		onFullScan: valueComparisonConditionFullScanHandler,
		async onIdx({ idxName, query, table, limit, offset }) {
			const index = table.index(idxName);

			const values = await index.getAll({
				limit,
				offset,
				range: { only: query.value },
			});

			return values;
		},
		onPrimary: ({ query, table, limit, offset }) =>
			table.getAll({
				limit,
				offset,
				range: { only: query.value },
			}),
	});

const getMatchesFromGt =
	createValueComparisonConditionExecutor<GreaterThanCondition>({
		async onCompositeIdx({ idxName, limit, offset, query, table }) {
			const index = table.index(idxName);

			const values = await index.getAll({
				limit,
				offset,
				range: { gt: { key: [query.value], open: !query.inclusive } },
			});

			return values;
		},
		onCompositePrimary: ({ limit, offset, query, table }) =>
			table.getAll({
				limit,
				offset,
				range: { gt: { key: [query.value], open: !query.inclusive } },
			}),
		onFullScan: valueComparisonConditionFullScanHandler,
		async onIdx({ idxName, query, table, limit, offset }) {
			const index = table.index(idxName);

			const values = await index.getAll({
				limit,
				offset,
				range: { gt: { key: query.value, open: !query.inclusive } },
			});

			return values;
		},
		onPrimary: ({ query, table, limit, offset }) =>
			table.getAll({
				limit,
				offset,
				range: { gt: { key: query.value, open: !query.inclusive } },
			}),
	});

const getMatchesFromLt =
	createValueComparisonConditionExecutor<LessThanCondition>({
		async onCompositeIdx({ idxName, limit, offset, query, table }) {
			const index = table.index(idxName);

			const values = await index.getAll({
				limit,
				offset,
				range: { lt: { key: [query.value], open: !query.inclusive } },
			});

			return values;
		},
		onCompositePrimary: ({ limit, offset, query, table }) =>
			table.getAll({
				limit,
				offset,
				range: { lt: { key: [query.value], open: !query.inclusive } },
			}),
		onFullScan: valueComparisonConditionFullScanHandler,
		async onIdx({ idxName, query, table, limit, offset }) {
			const index = table.index(idxName);

			const values = await index.getAll({
				limit,
				offset,
				range: { lt: { key: query.value, open: !query.inclusive } },
			});

			return values;
		},
		onPrimary: ({ query, table, limit, offset }) =>
			table.getAll({
				limit,
				offset,
				range: { lt: { key: query.value, open: !query.inclusive } },
			}),
	});

const getMatchesFromRange =
	createValueComparisonConditionExecutor<FullyBoundedRangeCondition>({
		async onCompositeIdx({
			idxName,
			limit,
			offset,
			query: { max, min },
			table,
		}) {
			const index = table.index(idxName);

			const values = await index.getAll({
				limit,
				offset,
				range: {
					gt: { key: [min.value], open: !min.inclusive },
					lt: { key: [max.value], open: !max.inclusive },
				},
			});

			return values;
		},
		onCompositePrimary: ({ limit, offset, query: { max, min }, table }) =>
			table.getAll({
				limit,
				offset,
				range: {
					gt: { key: [min.value], open: !min.inclusive },
					lt: { key: [max.value], open: !max.inclusive },
				},
			}),
		onFullScan: valueComparisonConditionFullScanHandler,
		async onIdx({ idxName, query: { max, min }, table, limit, offset }) {
			const index = table.index(idxName);

			const values = await index.getAll({
				limit,
				offset,
				range: {
					gt: { key: min.value, open: !min.inclusive },
					lt: { key: max.value, open: !max.inclusive },
				},
			});

			return values;
		},
		onPrimary: ({ query: { max, min }, table, limit, offset }) =>
			table.getAll({
				limit,
				offset,
				range: {
					gt: { key: min.value, open: !min.inclusive },
					lt: { key: max.value, open: !max.inclusive },
				},
			}),
	});

interface ApplyLimitAndOffsetToResultCtx {
	/** This should ideally just be ReadonlyArray<GenericObject> but i didn't feel like casting the results of `getMany()` */
	arr: ReadonlyArray<GenericObject | undefined>;
	limit: number | undefined;
	offset: number | undefined;
}
const applyLimitAndOffsetToResult = ({
	arr,
	limit = Infinity,
	offset = 0,
}: ApplyLimitAndOffsetToResultCtx): GenericObjectArray => {
	const newArr: GenericObject[] = [];

	for (let i = 0; i < arr.length; i++) {
		if (i < offset) continue;

		if (newArr.length === limit) break;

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

		const allOtherKeys = getDifferenceOfAdapterKeys(allKeys, flattenedMatches);

		return getMany(allOtherKeys).then((arr) =>
			applyLimitAndOffsetToResult({ arr, limit, offset }),
		);
	} else {
		return matchedKeysPromise
			.then(dedupeAdapterKeys)
			.then((arr) => getMany(...arr))
			.then((arr) => applyLimitAndOffsetToResult({ arr, limit, offset }));
	}
};

const getMatchesFromInArray =
	createValueComparisonConditionExecutor<InArrayCondition>({
		onCompositeIdx({
			idxName,
			limit,
			offset,
			query: { value: comparisonValues, negated },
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
				negated,
				offset,
			});
		},
		onCompositePrimary: ({
			limit,
			offset,
			query: { value: comparisonValues, negated },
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
				negated,
				offset,
			});
		},
		onFullScan: valueComparisonConditionFullScanHandler,
		onIdx({
			idxName,
			query: { value: comparisonValues, negated },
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
				negated,
				offset,
			});
		},
		onPrimary: ({
			query: { value: comparisonValues, negated },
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
				negated,
				offset,
			});
		},
	});

export const getArrayOfMatchesFromQuery: QueryExecutor = async ({
	query,
	trx,
	limit,
	offset,
}) => {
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
		case "isNull":
		case "and":
		case "or":
		case "not":
			return [];
		default:
			throw DrizzlidbError.fromNever(query);
	}
};
