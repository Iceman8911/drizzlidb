import {
	type AdapterValueDirectlyIndexable,
	type AdapterValueGetTypeAtPathInObject,
	getIdFromDirectlyIndexableAdapterValue,
} from "@repo/adapter/shared";
import { DrizzlidbError, DrizzlidbErrorCodeEnum } from "@repo/error";
import type { Tagged, ValueOf } from "type-fest";
import { BaseColumn } from "../../column/base";
import type { ColumnHelper_InferSelectObjectType } from "../../column/shared/column-helpers";
import { getAllUpperAndLowerCaseCombinations } from "../../shared/util";
import {
	type AnyQueryArgColumn,
	path,
	type QueryArgColumnWithPath,
} from "../shared/utils";

type ValidComparisonValue = AdapterValueDirectlyIndexable;

type ConditionId = Tagged<string, "query-condition-id">;
type ColumnLikeId = Tagged<string, "column-like-id">;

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

const getIdFromColumnLike = (columnLike: AnyQueryArgColumn): ColumnLikeId =>
	(columnLike instanceof BaseColumn
		? columnLike.id
		: `${columnLike.column.id}_path:[${columnLike.path}]`) as ColumnLikeId;

/** For conditions that cannot be transformed into other conditions when negated because determining their complement condition is infeasible or non-performant.
 *
 * E.g. `like`, `isArray`
 */
interface IsNegatableCondition {
	/** If `true`, the query algo should use a full scan and use the negation of the evaluated conditions */
	negated: boolean;
}

/** Basic data that must exist in each condition */
abstract class BaseCondition {
	/** Since the constituents don't change, this cache will not be manually cleared */
	#idCache: string = "";

	/** Discriminator for type unions */
	abstract readonly type: ConditionType;

	/** Method for generating unique ids */
	protected abstract _getId(): string;

	get id(): ConditionId {
		if (!this.#idCache) this.#idCache = this._getId();

		return this.#idCache as ConditionId;
	}

	/** To reduce repetition */
	protected get _idPrefix(): string {
		return `conditionType:[${this.type}]`;
	}
}

abstract class LogicalComparisonCondition extends BaseCondition {
	/** Map of all the conditions for comparison. */
	readonly conditions: ReadonlyMap<ConditionId, QueryCondition>;

	/** Other condition types.
	 *
	 * This exists so it's easier to reconstruct the entire map of conditions from `valueConditions` and `nonValueConditions`.
	 */
	readonly nonValueConditions: ReadonlyMap<ConditionId, QueryCondition>;
	/** Logical grouping of value comparison condition types since they will be accessed frequently when normalizing. */
	readonly valueConditions: Readonly<{
		eq: ReadonlyMap<ColumnLikeId, ReadonlyArray<EqualityCondition>>;
		gt: ReadonlyMap<ColumnLikeId, ReadonlyArray<GreaterThanCondition>>;
		inArray: ReadonlyMap<ColumnLikeId, ReadonlyArray<InArrayCondition>>;
		like: ReadonlyMap<ColumnLikeId, ReadonlyArray<LikeCondition>>;
		lt: ReadonlyMap<ColumnLikeId, ReadonlyArray<LessThanCondition>>;
		range: ReadonlyMap<ColumnLikeId, ReadonlyArray<FullyBoundedRangeCondition>>;
	}>;

	constructor(
		/** Conditions to perform a logical comparison with */
		conditionArgs: QueryConditions,
	) {
		super();

		const conditions = new Map<ConditionId, QueryCondition>();

		const valueConditions = {
			eq: new Map<ColumnLikeId, Array<EqualityCondition>>(),
			gt: new Map<ColumnLikeId, Array<GreaterThanCondition>>(),
			inArray: new Map<ColumnLikeId, Array<InArrayCondition>>(),
			like: new Map<ColumnLikeId, Array<LikeCondition>>(),
			lt: new Map<ColumnLikeId, Array<LessThanCondition>>(),
			range: new Map<ColumnLikeId, Array<FullyBoundedRangeCondition>>(),
		};

		const nonValueConditions = new Map<ConditionId, QueryCondition>();

		for (const condition of conditionArgs) {
			switch (condition.type) {
				case "gt":
				case "eq":
				case "like":
				case "inArray":
				case "lt":
				case "range": {
					const { columnLikeId, type } = condition;
					const existing = valueConditions[type].get(columnLikeId) ?? [];

					//@ts-expect-error Typescript can't narrow it properly but this is logically alright
					existing.push(condition);

					//@ts-expect-error Typescript can't narrow it properly but this is logically alright
					valueConditions[type].set(columnLikeId, existing);

					break;
				}
				case "and":
				case "or":
				case "not":
					nonValueConditions.set(condition.id, condition);
					break;
				default:
					throw DrizzlidbError.fromNever(condition);
			}

			// Free deduplication of identical conditions :D
			conditions.set(condition.id, condition);
		}

		this.conditions = conditions;
		this.valueConditions = valueConditions;
		this.nonValueConditions = nonValueConditions;
	}

	protected override _getId(): string {
		return `${this._idPrefix}_conditionIds:[${[...this.conditions.keys()].join("_")}]`;
	}
}

export class AndCondition extends LogicalComparisonCondition {
	override readonly type = "and";
}

export class OrCondition extends LogicalComparisonCondition {
	override readonly type = "or";
}

interface HasColumnLike {
	readonly columnLikeId: ColumnLikeId;
}

abstract class ValueComparisonCondition
	extends BaseCondition
	implements HasColumnLike
{
	readonly columnLikeId: ColumnLikeId;

	constructor(
		/** Column to make the comparison with */
		readonly columnLike: AnyQueryArgColumn,

		/** A sortable value to make the comparison */
		readonly value: ValidComparisonValue,
	) {
		super();

		this.columnLikeId = getIdFromColumnLike(this.columnLike);
	}

	protected override _getId(): string {
		return `${this._idPrefix}_${this.columnLikeId}_${this._valueId}`;
	}

	protected get _valueId(): string {
		return `value:[${getIdFromDirectlyIndexableAdapterValue(this.value)}]`;
	}
}

export class EqualityCondition extends ValueComparisonCondition {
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

	protected override _getId(): string {
		return `${this._idPrefix}_${this.columnLikeId}_${this._valueId}_inclusive:[${this.inclusive}]`;
	}
}

export class GreaterThanCondition extends PartiallyBoundedRangeCondition {
	override readonly type = "gt";
}

export class LessThanCondition extends PartiallyBoundedRangeCondition {
	override readonly type = "lt";
}

export class InArrayCondition
	extends ValueComparisonCondition
	implements IsNegatableCondition
{
	override readonly type = "inArray";

	constructor(
		/** Column to make the comparison with */
		columnLike: AnyQueryArgColumn,

		/** An array of values to make the comparison */
		override readonly value: ValidComparisonValue[],

		readonly negated = false,
	) {
		super(columnLike, value);
	}
}

export class LikeCondition
	extends ValueComparisonCondition
	implements IsNegatableCondition, HasColumnLike
{
	override readonly type = "like";
	/** The value here is just the stringified regex and is not really used :p */
	override readonly value: string;

	constructor(
		/** Column to make the comparison with */
		columnLike: AnyQueryArgColumn,

		/** Arbitrary regex for string matching */
		readonly regex: RegExp,

		readonly negated = false,
	) {
		super(columnLike, regex.source);

		this.value = regex.source;
	}
}

export class NotCondition extends BaseCondition {
	override readonly type = "not";

	constructor(readonly condition: QueryCondition) {
		super();
	}

	protected override _getId(): string {
		return `${this._idPrefix}_${this.condition.id}`;
	}
}

export class FullyBoundedRangeCondition
	extends BaseCondition
	implements HasColumnLike
{
	readonly columnLike: AnyQueryArgColumn;
	readonly columnLikeId: ColumnLikeId;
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
		this.columnLikeId = getIdFromColumnLike(this.columnLike);

		// If it's shaped like a duck, it's a duck
		this.min = greaterThanCondition;
		this.max = lessThanCondition;
	}

	/** Returns the `and` condition form of a range. Useful for stuff like negation normalization */
	get asBoundedAnd(): AndCondition {
		return new AndCondition([
			new GreaterThanCondition(
				this.columnLike,
				this.min.value,
				this.min.inclusive,
			),
			new LessThanCondition(
				this.columnLike,
				this.max.value,
				this.max.inclusive,
			),
		]);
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
	| LikeCondition
	| FullyBoundedRangeCondition
	| NotCondition;
export type QueryConditions = ReadonlyArray<QueryCondition>;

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

const range = (
	...args: ConstructorParameters<typeof FullyBoundedRangeCondition>
): FullyBoundedRangeCondition => new FullyBoundedRangeCondition(...args);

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
	return and(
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
			combos.map<AndCondition>((str) =>
				and(
					gte(columnLike, str as never),
					lte(columnLike, `${str}\uffff` as never),
				),
			),
		);
	}

	// Default to simple regex
	return new LikeCondition(columnLike, new RegExp(`^${prefix}`));
};

const and = (...conditions: QueryConditions): AndCondition =>
	new AndCondition(conditions);

const or = (...conditions: QueryConditions): OrCondition =>
	new OrCondition(conditions);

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
	range,
} as const;
export type QueryConditionMethods = typeof QueryConditionMethods;
