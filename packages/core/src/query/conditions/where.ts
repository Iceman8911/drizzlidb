import {
	type AdapterValueDirectlyIndexable,
	type AdapterValueGetTypeAtPathInObject,
	getIdFromDirectlyIndexableAdapterValue,
} from "@repo/adapter/shared";
import { DrizzlidbError, DrizzlidbErrorCodeEnum } from "@repo/error";
import type { ValueOf } from "type-fest";
import { BaseColumn } from "../../column/base";
import type { ColumnHelper_InferSelectObjectType } from "../../column/shared/column-helpers";
import { getAllUpperAndLowerCaseCombinations } from "../../shared/util";
import {
	type AnyQueryArgColumn,
	path,
	type QueryArgColumnWithPath,
} from "../shared/utils";

type ValidComparisonValue = AdapterValueDirectlyIndexable;

type AtLeastTwoConditions = readonly [
	QueryCondition,
	QueryCondition,
	...QueryCondition[],
];

type ConditionType =
	| "and"
	| "or"
	| "not"
	| "gt"
	| "lt"
	| "eq"
	| "range"
	| "like"
	| "inArray";

const getIdFromColumnLike = (columnLike: AnyQueryArgColumn) =>
	columnLike instanceof BaseColumn
		? columnLike.id
		: `${columnLike.column.id}_path:[${columnLike.path}]`;

/** Basic data that must exist in each condition */
abstract class BaseCondition {
	/** Since the constituents don't change, this cache will not be manually cleared */
	#idCache: string = "";

	/** Discriminator for type unions */
	abstract readonly type: ConditionType;

	/** Method for generating unique ids */
	protected abstract _getId(): string;

	get id(): string {
		if (!this.#idCache) this.#idCache = this._getId();

		return this.#idCache;
	}

	/** To reduce repetition */
	protected get _idPrefix(): string {
		return `conditionType:[${this.type}]`;
	}
}

abstract class LogicalComparisonCondition extends BaseCondition {
	/** Conditions to perform a logical comparison with */
	readonly conditions: AtLeastTwoConditions;

	constructor(...conditions: AtLeastTwoConditions) {
		super();

		this.conditions = conditions;
	}

	override _getId(): string {
		return `${this._idPrefix}_conditionIds:[${this.conditions.map((condition) => condition.id).join("_")}]`;
	}
}

class AndCondition extends LogicalComparisonCondition {
	override readonly type = "and";
}

class OrCondition extends LogicalComparisonCondition {
	override readonly type = "or";
}

abstract class ValueComparisonCondition extends BaseCondition {
	constructor(
		/** Column to make the comparison with */
		readonly columnLike: AnyQueryArgColumn,

		/** A sortable value to make the comparison */
		readonly value: ValidComparisonValue,
	) {
		super();
	}

	override _getId(): string {
		return `${this._idPrefix}_${getIdFromColumnLike(this.columnLike)}_${this.#valueId}`;
	}

	get #valueId(): string {
		return `value:[${getIdFromDirectlyIndexableAdapterValue(this.value)}]`;
	}
}

class EqualityCondition extends ValueComparisonCondition {
	override readonly type = "eq";
}

interface RangeBoundary {
	/** If `true`, includes the given value in the range (`gte` / `lte) else excludes it (`gt` / `lt`) */
	inclusive: boolean;
	value: ValidComparisonValue;
}

abstract class PartiallyBoundedRangeCondition
	extends ValueComparisonCondition
	implements RangeBoundary
{
	constructor(
		columnLike: AnyQueryArgColumn,

		value: ValidComparisonValue,

		readonly inclusive: boolean,
	) {
		super(columnLike, value);
	}
}

class GreaterThanCondition extends PartiallyBoundedRangeCondition {
	override readonly type = "gt";
}

class LessThanCondition extends PartiallyBoundedRangeCondition {
	override readonly type = "lt";
}

class InArrayCondition extends ValueComparisonCondition {
	override readonly type = "inArray";

	constructor(
		/** Column to make the comparison with */
		columnLike: AnyQueryArgColumn,

		/** An array of values to make the comparison */
		override readonly value: ValidComparisonValue[],
	) {
		super(columnLike, value);
	}
}

class LikeCondition extends BaseCondition {
	override readonly type = "like";

	constructor(
		/** Column to make the comparison with */
		readonly columnLike: AnyQueryArgColumn,

		/** Arbitrary regex for string matching */
		readonly regex: RegExp,
	) {
		super();
	}

	override _getId(): string {
		return `${this._idPrefix}_${getIdFromColumnLike(this.columnLike)}_${this.#regexId}`;
	}

	get #regexId(): string {
		return `${this.regex.source}`;
	}
}

class NotCondition extends BaseCondition {
	override readonly type = "not";

	constructor(readonly condition: QueryCondition) {
		super();
	}

	protected override _getId(): string {
		return `${this._idPrefix}_${this.condition.id}`;
	}
}

class FullyBoundedRangeCondition extends BaseCondition {
	readonly columnLike: AnyQueryArgColumn;
	readonly min: RangeBoundary;
	readonly max: RangeBoundary;

	override readonly type = "range";

	constructor(
		greaterThanCondition: GreaterThanCondition,
		lessThanCondition: LessThanCondition,
	) {
		super();

		const greaterThanConditionColumnLikeId = getIdFromColumnLike(
			greaterThanCondition.columnLike,
		);
		const lessThanConditionColumnLikeId = getIdFromColumnLike(
			lessThanCondition.columnLike,
		);

		if (greaterThanConditionColumnLikeId !== lessThanConditionColumnLikeId)
			throw new DrizzlidbError({
				code: DrizzlidbErrorCodeEnum.InvalidQuery,
				message: `Expected same columns (and paths). Got: ${greaterThanConditionColumnLikeId} & ${lessThanConditionColumnLikeId}`,
			});

		this.columnLike = greaterThanCondition.columnLike;

		// If it's shaped like a duck, it's a duck
		this.min = lessThanCondition;
		this.max = greaterThanCondition;
	}

	static #getRangeBoundaryId({ inclusive, value }: RangeBoundary): string {
		return `value:[${getIdFromDirectlyIndexableAdapterValue(value)}]_inclusive:[${inclusive}]`;
	}

	protected override _getId(): string {
		return `${this._idPrefix}_${getIdFromColumnLike(this.columnLike)}_max:[${FullyBoundedRangeCondition.#getRangeBoundaryId(this.max)}]_min:[${FullyBoundedRangeCondition.#getRangeBoundaryId(this.min)}]`;
	}
}

/** Any condition class used in query building */
export type QueryCondition =
	| AndCondition
	| OrCondition
	| EqualityCondition
	| GreaterThanCondition
	| LessThanCondition
	| InArrayCondition
	| NotCondition
	| LikeCondition
	| FullyBoundedRangeCondition;

type InferColumnSelectType<TColumnLike extends AnyQueryArgColumn> =
	TColumnLike extends BaseColumn
		? ValueOf<ColumnHelper_InferSelectObjectType<TColumnLike>>
		: TColumnLike extends QueryArgColumnWithPath
			? AdapterValueGetTypeAtPathInObject<
					ValueOf<ColumnHelper_InferSelectObjectType<TColumnLike["column"]>>,
					TColumnLike["path"]
				>
			: never;

const eq = <const TColumnLike extends AnyQueryArgColumn>(
	columnLike: TColumnLike,
	value: InferColumnSelectType<TColumnLike>,
): EqualityCondition => new EqualityCondition(columnLike, value);

const gt = <const TColumnLike extends AnyQueryArgColumn>(
	columnLike: TColumnLike,
	value: InferColumnSelectType<TColumnLike>,
): GreaterThanCondition => new GreaterThanCondition(columnLike, value, false);

const gte = <const TColumnLike extends AnyQueryArgColumn>(
	columnLike: TColumnLike,
	value: InferColumnSelectType<TColumnLike>,
): GreaterThanCondition => new GreaterThanCondition(columnLike, value, true);

const lt = <const TColumnLike extends AnyQueryArgColumn>(
	columnLike: TColumnLike,
	value: InferColumnSelectType<TColumnLike>,
): LessThanCondition => new LessThanCondition(columnLike, value, false);

const lte = <const TColumnLike extends AnyQueryArgColumn>(
	columnLike: TColumnLike,
	value: InferColumnSelectType<TColumnLike>,
): LessThanCondition => new LessThanCondition(columnLike, value, true);

const inArray = <const TColumnLike extends AnyQueryArgColumn>(
	columnLike: TColumnLike,
	value: [
		InferColumnSelectType<TColumnLike>,
		...InferColumnSelectType<TColumnLike>[],
	],
): InArrayCondition => new InArrayCondition(columnLike, value);

const extractValidPrefixFromString = (str: string): string => {
	const [prefixToMatch, percentChar, ...rest] = str.split("%");

	// Ensure the last character is a "%" and there is an actual string before the "%"
	// "foo%" -> GOOD
	// "foo%%" -> GOOD (The second-to-last "%" is treated like a regular character)
	// "foo" -> BAD
	// "%" -> BAD
	// "foo%bar" -> BAD
	if (
		percentChar !== "%" ||
		!prefixToMatch ||
		prefixToMatch.includes("%") ||
		rest.length
	)
		throw new DrizzlidbError({
			code: DrizzlidbErrorCodeEnum.InvalidQuery,
			message: `Expected a prefix string pattern, got: ${str}`,
		});

	return prefixToMatch;
};

/** Supports an SQL-style prefix match string since that's the easiest and least expensive pattern to convert to a fully bounded ranged scan */
type StringComparisonPattern = `${string}%` | RegExp;

/** Case sensitive string comparison.
 *
 * NOTE: If given a regexp that ignores case sensitivity, it follows the regex's rule.
 */
const like = <const TColumnLike extends AnyQueryArgColumn>(
	columnLike: TColumnLike,
	pattern: StringComparisonPattern,
): AndCondition | LikeCondition => {
	if (pattern instanceof RegExp) return new LikeCondition(columnLike, pattern);

	const prefix = extractValidPrefixFromString(pattern);

	// Use a range scan between "foo" and "foo￿" (the latter of which is ALWAYS last lexicographically)
	return new AndCondition(
		gte(columnLike, prefix as never),
		lte(columnLike, `${prefix}\uffff` as never),
	);
};

/** Case insensitive string comparison.
 *
 * NOTE: If given a regexp that enforces case sensitivity, it follows the regex's rule.
 */
const ilike = <const TColumnLike extends AnyQueryArgColumn>(
	columnLike: TColumnLike,
	pattern: StringComparisonPattern,
): OrCondition | LikeCondition => {
	if (pattern instanceof RegExp) return new LikeCondition(columnLike, pattern);

	const prefix = extractValidPrefixFromString(pattern);

	// NOTE: To avoid combinatorial explosions, limit to a relatively safe character length.
	// Excluding the final "%", a string of 4 characters results in 16 (2 ^ 4) combinations / range scans :p
	if (prefix.length < 5) {
		const combos = getAllUpperAndLowerCaseCombinations(prefix);

		return new OrCondition(
			...(combos.map<AndCondition>(
				(str) =>
					new AndCondition(
						gte(columnLike, str as never),
						lte(columnLike, `${str}\uffff` as never),
					),
			) as [AndCondition, AndCondition, ...AndCondition[]]),
		);
	}

	// Default to simple regex
	return new LikeCondition(columnLike, new RegExp(`^${prefix}`));
};

const and = (...conditions: AtLeastTwoConditions): AndCondition =>
	new AndCondition(...conditions);

const or = (...conditions: AtLeastTwoConditions): OrCondition =>
	new OrCondition(...conditions);

const not = (condition: QueryCondition): NotCondition =>
	new NotCondition(condition);

export const QueryConditionMethods = {
	and,
	eq,
	gt,
	gte,
	ilike,
	inArray,
	like,
	lt,
	lte,
	not,
	or,
	path,
} as const;
export type QueryConditionMethods = typeof QueryConditionMethods;
