import type { Tagged } from "type-fest";
import {
	type AdapterSortableValue,
	compareSortableValues,
	getIdFromAdapterSortableValue,
} from "@/adapter/shared";
import type {
	ColumnLike,
	DoesColumnLikeHaveOrderingSemantics,
	GetColumnFromColumnLike,
	InferOutputTypeFromColumnLike,
} from "@/column/shared/column-like";
import { type CreateDrizzlidbErrorMessage, DrizzlidbError } from "@/error";
import { createInvalidQueryError } from "@/shared/error";
import type { AtLeastOne, Satisfies } from "@/shared/types/util";
import {
	getColumnFromColumnLike,
	isColumn,
	isColumnLikeIndexable,
} from "../../column/base";
import {
	getAllUpperAndLowerCaseCombinations,
	getRandomUuid,
} from "../../shared/util";

export type ConditionId = Tagged<string, "condition-id">;
export type ConditionColumnLikeId = Tagged<string, "condition-column-like-id">;
export type ConditionValueId = Tagged<string, "condition-value-id">;

type ValueComparisonConditionType =
	| "gt"
	| "lt"
	| "eq"
	| "range"
	| "like"
	| "inArray"
	| "isNull"
	| "custom";

type NonValueComparisonConditionType = "and" | "or" | "not";

type ConditionType =
	| ValueComparisonConditionType
	| NonValueComparisonConditionType;

const getIdFromColumnLike = (columnLike: ColumnLike): ConditionColumnLikeId =>
	(isColumn(columnLike)
		? columnLike.id
		: `${columnLike.column.id}_path:[${columnLike.keyPath}]`) as ConditionColumnLikeId;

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
	private idCache_: string = "";

	/** Discriminator for type unions */
	abstract readonly type: ConditionType;

	/** Method for generating unique ids */
	protected abstract getId_(): string;

	get id(): ConditionId {
		if (!this.idCache_)
			this.idCache_ = `conditionType:[${this.type}]_${this.getId_()}`;

		return this.idCache_ as ConditionId;
	}
}

abstract class ConditionWithAnyColumnLike extends BaseCondition {
	readonly columnLikeId_: ConditionColumnLikeId;

	constructor(
		/** Column-like to make the comparison with */
		readonly columnLike_: ColumnLike,
	) {
		super();

		this.columnLikeId_ = getIdFromColumnLike(columnLike_);
	}
}

abstract class ConditionWithSortableColumnLike extends ConditionWithAnyColumnLike {
	constructor(columnLike_: ColumnLike) {
		if (!isColumnLikeIndexable(columnLike_))
			throw createInvalidQueryError(
				`Column '${getColumnFromColumnLike(columnLike_).name}' cannot be used in comparisons since it lacks sorting semantics`,
			);

		super(columnLike_);
	}
}

type ConditionMap = ReadonlyMap<ConditionId, QueryCondition>;

type ValueComparisonConditionTypeToClass = Satisfies<
	{
		custom: CustomCondition;
		eq: EqualityCondition;
		gt: GreaterThanCondition;
		inArray: InArrayCondition;
		isNull: IsNullCondition;
		like: LikeCondition;
		lt: LessThanCondition;
		range: FullyBoundedRangeCondition;
	},
	Record<ValueComparisonConditionType, ValueComparisonCondition>
>;

type CreateValueComparisonConditionMap<TMode extends "readonly" | "writable"> =
	"readonly" extends TMode
		? {
				readonly [K in keyof ValueComparisonConditionTypeToClass]: ReadonlyMap<
					ConditionColumnLikeId,
					ReadonlyArray<ValueComparisonConditionTypeToClass[K]>
				>;
			}
		: {
				[K in keyof ValueComparisonConditionTypeToClass]: Map<
					ConditionColumnLikeId,
					Array<ValueComparisonConditionTypeToClass[K]>
				>;
			};

type ValueComparisonConditionMap =
	CreateValueComparisonConditionMap<"readonly">;

type PartialValueConditionMap = Partial<ValueComparisonConditionMap>;

type NonValueConditionMap = Readonly<{
	and: ReadonlyMap<ConditionId, AndCondition>;
	or: ReadonlyMap<ConditionId, OrCondition>;
	not: ReadonlyMap<ConditionId, NotCondition>;
}>;

type PartialNonValueConditionMap = Partial<NonValueConditionMap>;

abstract class _LogicalComparisonCondition extends BaseCondition {
	/** Map of all the conditions for comparison. */
	readonly conditions_: ConditionMap;

	/** Other condition types.
	 *
	 * This exists so it's easier to reconstruct the entire map of conditions from `valueConditions` and `nonValueConditions`.
	 */
	readonly nonValueConditions_: NonValueConditionMap;
	/** Logical grouping of value comparison condition types since they will be accessed frequently when normalizing. */
	readonly valueConditions_: ValueComparisonConditionMap;

	constructor(
		/** Conditions to perform a logical comparison with */
		conditionArgs: QueryConditions,
	) {
		super();

		const conditions = new Map<ConditionId, QueryCondition>();

		const valueConditions: CreateValueComparisonConditionMap<"writable"> = {
			custom: new Map(),
			eq: new Map(),
			gt: new Map(),
			inArray: new Map(),
			isNull: new Map(),
			like: new Map(),
			lt: new Map(),
			range: new Map(),
		};

		const nonValueConditions = {
			and: new Map<ConditionId, AndCondition>(),
			not: new Map<ConditionId, NotCondition>(),
			or: new Map<ConditionId, OrCondition>(),
		};

		for (const condition of conditionArgs) {
			switch (condition.type) {
				case "custom":
				case "gt":
				case "eq":
				case "like":
				case "inArray":
				case "isNull":
				case "lt":
				case "range": {
					const { columnLikeId_, type: type_ } = condition;
					const existing = valueConditions[type_].get(columnLikeId_) ?? [];

					//@ts-expect-error Typescript can't narrow it properly but this is logically alright
					existing.push(condition);

					//@ts-expect-error Typescript can't narrow it properly but this is logically alright
					valueConditions[type_].set(columnLikeId_, existing);

					break;
				}
				case "and":
				case "or":
				case "not":
					//@ts-expect-error Typescript can't narrow it properly but this is logically alright
					nonValueConditions[condition.type].set(condition.id, condition);
					break;
				default:
					throw DrizzlidbError.fromNever(condition);
			}

			// Free deduplication of identical conditions :D
			conditions.set(condition.id, condition);
		}

		this.conditions_ = conditions;
		this.valueConditions_ = valueConditions;
		this.nonValueConditions_ = nonValueConditions;
	}

	protected static from_<TCtor extends typeof _LogicalComparisonCondition>(
		valueConditions: PartialValueConditionMap,
		nonValueConditions: PartialNonValueConditionMap,
		ctor: TCtor,
	): InstanceType<TCtor> {
		//@ts-expect-error Should be allowed to construct abstract classes in static methods
		return new ctor([
			..._LogicalComparisonCondition.turnNonValueConditionsToIterable_(
				nonValueConditions,
			),
			..._LogicalComparisonCondition.turnValueConditionsToIterable_(
				valueConditions,
			),
		]);
	}

	private static *turnNonValueConditionsToIterable_(
		valueConditions: PartialNonValueConditionMap,
	): Generator<QueryCondition> {
		let key: keyof typeof valueConditions;

		for (key in valueConditions) {
			const conditionMap = valueConditions[key]?.values() ?? [];

			yield* conditionMap;
		}
	}

	private static *turnValueConditionsToIterable_(
		valueConditions: PartialValueConditionMap,
	): Generator<QueryCondition> {
		let key: keyof typeof valueConditions;

		for (key in valueConditions) {
			const conditionMapIter = valueConditions[key]?.values() ?? [];

			for (const conditions of conditionMapIter) {
				yield* conditions;
			}
		}
	}

	protected override getId_(): string {
		return `conditionIds:[${[...this.conditions_.keys()].join("_")}]`;
	}
}

export class AndCondition extends _LogicalComparisonCondition {
	override readonly type = "and";

	static from(
		valueConditions: PartialValueConditionMap,
		nonValueConditions: PartialNonValueConditionMap,
	): AndCondition {
		return AndCondition.from_(
			valueConditions,
			nonValueConditions,
			AndCondition,
		);
	}
}

export class OrCondition extends _LogicalComparisonCondition {
	override readonly type = "or";

	static from(
		valueConditions: PartialValueConditionMap,
		nonValueConditions: PartialNonValueConditionMap,
	): OrCondition {
		return OrCondition.from_(valueConditions, nonValueConditions, OrCondition);
	}
}

interface IsEvaluable {
	/** Compares the given value with the internal one in the condition and returns true if the given value satisfies the condition, else false */
	eval(val: AdapterSortableValue): boolean;
}

abstract class _ValueComparisonCondition
	extends ConditionWithSortableColumnLike
	implements IsEvaluable
{
	readonly valueId_: ConditionValueId;

	constructor(
		columnLike_: ColumnLike,

		/** A sortable value to make the comparison */
		readonly value_: AdapterSortableValue,
	) {
		super(columnLike_);

		this.valueId_ =
			`value:[${getIdFromAdapterSortableValue(this.value_)}]` as ConditionValueId;
	}

	/** Compares the given value with the internal one in the condition and returns true if the given value satisfies the condition, else false */
	abstract eval(val: AdapterSortableValue): boolean;

	protected override getId_(): string {
		return `${this.columnLikeId_}_${this.valueId_}`;
	}
}

export class EqualityCondition extends _ValueComparisonCondition {
	override readonly type = "eq";

	override eval(val: AdapterSortableValue): boolean {
		return compareSortableValues(val, this.value_) === 0;
	}
}

interface RangeBoundary {
	/** If `true`, includes the given value in the range (`gte` / `lte) else excludes it (`gt` / `lt`) */
	inclusive_: boolean;
	value_: AdapterSortableValue;
}

abstract class PartiallyBoundedRangeCondition
	extends _ValueComparisonCondition
	implements RangeBoundary
{
	constructor(
		columnLike_: ColumnLike,

		value_: AdapterSortableValue,

		readonly inclusive_: boolean,
	) {
		super(columnLike_, value_);
	}

	protected override getId_(): string {
		return `${this.columnLikeId_}_${this.valueId_}_inclusive:[${this.inclusive_}]`;
	}
}

export class GreaterThanCondition extends PartiallyBoundedRangeCondition {
	override readonly type = "gt";

	override eval(val: AdapterSortableValue): boolean {
		const comparison = compareSortableValues(val, this.value_);

		return this.inclusive_ ? comparison >= 0 : comparison > 0;
	}
}

export class LessThanCondition extends PartiallyBoundedRangeCondition {
	override readonly type = "lt";

	override eval(val: AdapterSortableValue): boolean {
		const comparison = compareSortableValues(val, this.value_);

		return this.inclusive_ ? comparison <= 0 : comparison < 0;
	}
}

export class InArrayCondition
	extends _ValueComparisonCondition
	implements IsNegatableCondition
{
	override readonly type = "inArray";

	constructor(
		/** Column to make the comparison with */
		columnLike_: ColumnLike,

		/** An array of values to make the comparison */
		override readonly value_: AtLeastOne<AdapterSortableValue>,

		readonly negated = false,
	) {
		super(columnLike_, value_);
	}

	override eval(val: AdapterSortableValue): boolean {
		return (
			this.negated !==
			this.value_.some(
				(comparisonValue) => compareSortableValues(val, comparisonValue) === 0,
			)
		);
	}

	protected override getId_(): string {
		return `${this.columnLikeId_}_${this.valueId_}_negated:[${this.negated}]`;
	}
}

const getIdFromRegex = (regex: RegExp) =>
	`regex:[source:[${regex.source}]_flags:[${regex.flags}]]`;

export class LikeCondition
	extends _ValueComparisonCondition
	implements IsNegatableCondition
{
	override readonly type = "like";

	constructor(
		/** Column to make the comparison with */
		columnLike_: ColumnLike,

		/** Arbitrary regex for string matching. Its id (source + flags) is reused as the comparison value. */
		readonly regex_: RegExp,

		readonly negated = false,
	) {
		if (regex_.global || regex_.sticky)
			throw createInvalidQueryError(
				`Stateful regexes (global or sticky) are disallowed due to unintuitive semantics. Got '${getIdFromRegex(regex_)}'`,
			);

		super(columnLike_, getIdFromRegex(regex_));
	}

	override eval(val: AdapterSortableValue): boolean {
		return (
			this.negated !== (typeof val === "string" ? this.regex_.test(val) : false)
		);
	}

	protected override getId_(): string {
		return `${this.columnLikeId_}_${this.valueId_}_negated:[${this.negated}]`;
	}
}

export class IsNullCondition
	extends ConditionWithAnyColumnLike
	implements IsNegatableCondition
{
	override readonly type = "isNull";

	constructor(
		columnLike_: ColumnLike,

		readonly negated = false,
	) {
		super(columnLike_);
	}

	eval(val: unknown): boolean {
		return this.negated !== (val === null);
	}

	protected override getId_(): string {
		return `${this.columnLikeId_}_negated:[${this.negated}]`;
	}
}

export class NotCondition extends BaseCondition {
	override readonly type = "not";

	constructor(readonly condition_: QueryCondition) {
		super();
	}

	protected override getId_(): string {
		return `${this.condition_.id}`;
	}
}

export class FullyBoundedRangeCondition
	extends ConditionWithSortableColumnLike
	implements IsEvaluable
{
	readonly min_: RangeBoundary;
	readonly max_: RangeBoundary;

	override readonly type = "range";

	constructor(
		gtCondition: GreaterThanCondition,
		ltCondition: LessThanCondition,
	) {
		const gtConditionColumnLikeId = getIdFromColumnLike(
			gtCondition.columnLike_,
		);
		const ltConditionColumnLikeId = getIdFromColumnLike(
			ltCondition.columnLike_,
		);

		if (gtConditionColumnLikeId !== ltConditionColumnLikeId)
			throw createInvalidQueryError(
				`Expected same columns (and paths). Got: ${gtConditionColumnLikeId} & ${ltConditionColumnLikeId}`,
			);

		if (compareSortableValues(gtCondition.value_, ltCondition.value_) > 0)
			throw createInvalidQueryError(
				`Expected value "${gtCondition.value_}" of greater-than condition "${gtCondition.id}" to be less than value "${ltCondition.value_}" of lesser-than condition "${ltCondition.id}"`,
			);

		super(gtCondition.columnLike_);

		// If it's shaped like a duck, it's a duck :3
		this.min_ = gtCondition;
		this.max_ = ltCondition;
	}

	/** Returns the `and` condition form of a range. Useful for stuff like negation normalization */
	get asBoundedAnd(): AndCondition {
		return new AndCondition([
			new GreaterThanCondition(
				this.columnLike_,
				this.min_.value_,
				this.min_.inclusive_,
			),
			new LessThanCondition(
				this.columnLike_,
				this.max_.value_,
				this.max_.inclusive_,
			),
		]);
	}

	eval(val: AdapterSortableValue): boolean {
		const minComparison = compareSortableValues(val, this.min_.value_);
		const maxComparison = compareSortableValues(val, this.max_.value_);

		const satisfiesMin = this.min_.inclusive_
			? minComparison >= 0
			: minComparison > 0;
		const satisfiesMax = this.max_.inclusive_
			? maxComparison <= 0
			: maxComparison < 0;

		return satisfiesMin && satisfiesMax;
	}

	private static getRangeBoundaryId_({
		inclusive_,
		value_,
	}: RangeBoundary): string {
		return `value:[${getIdFromAdapterSortableValue(value_)}]_inclusive:[${inclusive_}]`;
	}

	protected override getId_(): string {
		return `${getIdFromColumnLike(this.columnLike_)}_max:[${FullyBoundedRangeCondition.getRangeBoundaryId_(this.max_)}]_min:[${FullyBoundedRangeCondition.getRangeBoundaryId_(this.min_)}]`;
	}
}

type CustomConditionCallback<TArgument = unknown> = (
	value: TArgument,
) => boolean;

export class CustomCondition
	extends ConditionWithAnyColumnLike
	implements IsEvaluable
{
	override readonly type = "custom";

	/** Sure this makes every instance unique, even if they have the same callbacks, however, Function.toString() fails for closures (i.e `const f => n => v => v > n; and(custom(c, f(1)), custom(c, f(2)))`, so it's better to be conservative than not. This is an escape hatch anyway */
	private instanceId_ = getRandomUuid();

	constructor(
		columnLike_: ColumnLike,
		private readonly callback_: CustomConditionCallback,
	) {
		super(columnLike_);
	}

	eval(val: unknown): boolean {
		return this.callback_(val);
	}

	protected override getId_(): string {
		return `${this.columnLikeId_}_callback:[${this.instanceId_}]`;
	}
}

export type ValueComparisonCondition =
	| EqualityCondition
	| GreaterThanCondition
	| LessThanCondition
	| InArrayCondition
	| LikeCondition
	| FullyBoundedRangeCondition
	| IsNullCondition
	| CustomCondition;

export type LogicalComparisonCondition = AndCondition | OrCondition;

/** Any condition class used in query building */
export type QueryCondition =
	| LogicalComparisonCondition
	| ValueComparisonCondition
	| NotCondition;
export type QueryConditions = ReadonlyArray<QueryCondition>;

type IncompatibleColumnLikeForValueComparisonErrorMessage<
	TColumnLike extends ColumnLike,
> =
	CreateDrizzlidbErrorMessage<`The column '${GetColumnFromColumnLike<TColumnLike>["name"]}' cannot be used for comparison since it lacks sensible sorting semantics`>;

const eq = function <const TColumnLike extends ColumnLike>(
	this: DoesColumnLikeHaveOrderingSemantics<TColumnLike> extends true
		? void
		: IncompatibleColumnLikeForValueComparisonErrorMessage<TColumnLike>,
	columnLike: TColumnLike,
	value: InferOutputTypeFromColumnLike<TColumnLike>,
): EqualityCondition {
	return new EqualityCondition(columnLike, value as AdapterSortableValue);
};

const gt = function <const TColumnLike extends ColumnLike>(
	this: DoesColumnLikeHaveOrderingSemantics<TColumnLike> extends true
		? void
		: IncompatibleColumnLikeForValueComparisonErrorMessage<TColumnLike>,
	columnLike: TColumnLike,
	value: InferOutputTypeFromColumnLike<TColumnLike>,
): GreaterThanCondition {
	return new GreaterThanCondition(
		columnLike,
		value as AdapterSortableValue,
		false,
	);
};

const gte = function <const TColumnLike extends ColumnLike>(
	this: DoesColumnLikeHaveOrderingSemantics<TColumnLike> extends true
		? void
		: IncompatibleColumnLikeForValueComparisonErrorMessage<TColumnLike>,
	columnLike: TColumnLike,
	value: InferOutputTypeFromColumnLike<TColumnLike>,
): GreaterThanCondition {
	return new GreaterThanCondition(
		columnLike,
		value as AdapterSortableValue,
		true,
	);
};

const lt = function <const TColumnLike extends ColumnLike>(
	this: DoesColumnLikeHaveOrderingSemantics<TColumnLike> extends true
		? void
		: IncompatibleColumnLikeForValueComparisonErrorMessage<TColumnLike>,
	columnLike: TColumnLike,
	value: InferOutputTypeFromColumnLike<TColumnLike>,
): LessThanCondition {
	return new LessThanCondition(
		columnLike,
		value as AdapterSortableValue,
		false,
	);
};

const lte = function <const TColumnLike extends ColumnLike>(
	this: DoesColumnLikeHaveOrderingSemantics<TColumnLike> extends true
		? void
		: IncompatibleColumnLikeForValueComparisonErrorMessage<TColumnLike>,
	columnLike: TColumnLike,
	value: InferOutputTypeFromColumnLike<TColumnLike>,
): LessThanCondition {
	return new LessThanCondition(columnLike, value as AdapterSortableValue, true);
};

const inArray = function <const TColumnLike extends ColumnLike>(
	this: DoesColumnLikeHaveOrderingSemantics<TColumnLike> extends true
		? void
		: IncompatibleColumnLikeForValueComparisonErrorMessage<TColumnLike>,
	columnLike: TColumnLike,
	value: AtLeastOne<InferOutputTypeFromColumnLike<TColumnLike>>,
): InArrayCondition {
	return new InArrayCondition(
		columnLike,
		value as AtLeastOne<AdapterSortableValue>,
	);
};

const custom = <const TColumnLike extends ColumnLike>(
	columnLike: TColumnLike,
	callback: CustomConditionCallback<InferOutputTypeFromColumnLike<TColumnLike>>,
): CustomCondition =>
	new CustomCondition(columnLike, callback as CustomConditionCallback);

type IncompatibleColumnLikeForNullability<TColumnLike extends ColumnLike> =
	CreateDrizzlidbErrorMessage<`Column '${GetColumnFromColumnLike<TColumnLike>["name"]}' cannot be nullable`>;

const isNull = function <const TColumnLike extends ColumnLike>(
	this: null extends InferOutputTypeFromColumnLike<TColumnLike>
		? void
		: IncompatibleColumnLikeForNullability<TColumnLike>,
	columnLike: TColumnLike,
): IsNullCondition {
	return new IsNullCondition(columnLike);
};

// "foo%" -> GOOD
// "foo%%" -> GOOD (The second-to-last "%" is treated like a regular character)
// "foo" -> BAD
// "%" -> BAD
// "foo%bar" -> BAD
const PREFIX_FROM_PREFIX_STRING_REGEX = /^(.+)%$/;
const ESCAPE_STRING_REGEX = /[.*+?^${}()|[\]\\]/g;

/** Escapes regex metacharacters so a literal string can be safely embedded in a RegExp. */
const escapeRegex = (str: string): string =>
	str.replace(ESCAPE_STRING_REGEX, "\\$&");

const extractValidPrefixFromString = (str: string): string => {
	// The capture group should be the second element
	const prefix = str.match(PREFIX_FROM_PREFIX_STRING_REGEX)?.[1];

	if (!prefix)
		throw createInvalidQueryError(
			`Expected a prefix string pattern, got: ${str}`,
		);

	return prefix;
};

/** Supports an SQL-style prefix match string since that's the easiest and least expensive pattern to convert to a fully bounded ranged scan */
type StringComparisonPattern = `${string}%` | RegExp;

type DoesColumnLikeStoreStringValue<TColumnLike extends ColumnLike> =
	InferOutputTypeFromColumnLike<TColumnLike> extends string ? true : false;

type ColumnLikeIncompatibleWithPatternMatchingErrorMessage<
	TColumnLike extends ColumnLike,
> =
	CreateDrizzlidbErrorMessage<`The column '${GetColumnFromColumnLike<TColumnLike>["name"]}' does not store strings and is incompatible with pattern matching`>;

/** Case sensitive string comparison.
 *
 * @throws if the pattern is a regex that ignores casing.
 */
const like = function <const TColumnLike extends ColumnLike>(
	this: DoesColumnLikeStoreStringValue<TColumnLike> extends true
		? void
		: ColumnLikeIncompatibleWithPatternMatchingErrorMessage<TColumnLike>,
	columnLike: TColumnLike,
	pattern: StringComparisonPattern,
): AndCondition | LikeCondition {
	if (pattern instanceof RegExp) {
		if (pattern.ignoreCase)
			throw createInvalidQueryError(
				`Regex '${pattern.source}' is not case-sensitive and is incompatible with 'like' conditions`,
			);

		return new LikeCondition(columnLike, pattern);
	}

	const prefix = extractValidPrefixFromString(pattern);

	// Use a range scan between "foo" and "foo￿" (the latter of which is ALWAYS last lexicographically)
	return and(
		new GreaterThanCondition(columnLike, prefix as AdapterSortableValue, true),
		new LessThanCondition(
			columnLike,
			`${prefix}\uffff` as AdapterSortableValue,
			true,
		),
	);
};

/** Case insensitive string comparison.
 *
 * @throws if the pattern is a regex that doesn't ignore casing.
 */
const ilike = function <const TColumnLike extends ColumnLike>(
	this: DoesColumnLikeStoreStringValue<TColumnLike> extends true
		? void
		: ColumnLikeIncompatibleWithPatternMatchingErrorMessage<TColumnLike>,
	columnLike: TColumnLike,
	pattern: StringComparisonPattern,
): OrCondition | LikeCondition {
	if (pattern instanceof RegExp) {
		if (!pattern.ignoreCase)
			throw createInvalidQueryError(
				`Regex '${pattern.source}' is not case-insensitive and is incompatible with 'ilike' conditions`,
			);

		return new LikeCondition(columnLike, pattern);
	}

	const prefix = extractValidPrefixFromString(pattern);

	// NOTE: To avoid combinatorial explosions, limit to a relatively safe character length.
	// Excluding the final "%", a string of 4 characters results in 16 (2 ^ 4) combinations / range scans :p
	const MAX_SAFE_PREFIX_LENGTH = 5;

	if (prefix.length < MAX_SAFE_PREFIX_LENGTH) {
		const combos = getAllUpperAndLowerCaseCombinations(prefix);

		return new OrCondition(
			combos.map<AndCondition>((str) =>
				and(
					new GreaterThanCondition(
						columnLike,
						str as AdapterSortableValue,
						true,
					),
					new LessThanCondition(
						columnLike,
						`${str}\uffff` as AdapterSortableValue,
						true,
					),
				),
			),
		);
	}

	// Default to simple case-insensitive regex
	return new LikeCondition(
		columnLike,
		new RegExp(`^${escapeRegex(prefix)}`, "i"),
	);
};

const and = (...conditions: QueryConditions): AndCondition =>
	new AndCondition(conditions);

const or = (...conditions: QueryConditions): OrCondition =>
	new OrCondition(conditions);

const not = (condition: QueryCondition): NotCondition =>
	new NotCondition(condition);

export const QueryConditionMethods = {
	and,
	custom,
	eq,
	gt,
	gte,
	ilike,
	inArray,
	isNull,
	like,
	lt,
	lte,
	not,
	or,
} as const;
export type QueryConditionMethods = typeof QueryConditionMethods;
