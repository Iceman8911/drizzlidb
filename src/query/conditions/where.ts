import type { Tagged } from "type-fest";
import {
	type AdapterSortableValue,
	compareSortableValues,
	getIdFromAdapterSortableValue,
} from "@/adapter/shared";
import type {
	ColumnLike,
	InferOutputTypeFromColumnLike,
} from "@/column/shared/column-like";
import {
	type CreateDrizzlidbErrorMessage,
	DrizzlidbError,
	DrizzlidbErrorCodeEnum,
} from "@/error";
import { Column } from "../../column/base";
import { getAllUpperAndLowerCaseCombinations } from "../../shared/util";

export type ConditionId = Tagged<string, "condition-id">;
export type ConditionColumnLikeId = Tagged<string, "condition-column-like-id">;
export type ConditionValueId = Tagged<string, "condition-value-id">;

type ConditionType =
	| "and"
	| "or"
	| "not"
	| "gt"
	| "lt"
	| "eq"
	| "range"
	| "like"
	| "inArray"
	| "isNull";

const getIdFromColumnLike = (columnLike: ColumnLike): ConditionColumnLikeId =>
	(columnLike instanceof Column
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
		if (!this.idCache_) this.idCache_ = this.getId_();

		return this.idCache_ as ConditionId;
	}

	/** To reduce repetition */
	protected get idPrefix_(): string {
		return `conditionType:[${this.type}]`;
	}
}

type ConditionMap = ReadonlyMap<ConditionId, QueryCondition>;

type ValueConditionMap = Readonly<{
	eq: ReadonlyMap<ConditionColumnLikeId, ReadonlyArray<EqualityCondition>>;
	gt: ReadonlyMap<ConditionColumnLikeId, ReadonlyArray<GreaterThanCondition>>;
	inArray: ReadonlyMap<ConditionColumnLikeId, ReadonlyArray<InArrayCondition>>;
	isNull: ReadonlyMap<ConditionColumnLikeId, ReadonlyArray<IsNullCondition>>;
	like: ReadonlyMap<ConditionColumnLikeId, ReadonlyArray<LikeCondition>>;
	lt: ReadonlyMap<ConditionColumnLikeId, ReadonlyArray<LessThanCondition>>;
	range: ReadonlyMap<
		ConditionColumnLikeId,
		ReadonlyArray<FullyBoundedRangeCondition>
	>;
}>;

type PartialValueConditionMap = Partial<ValueConditionMap>;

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
	readonly valueConditions_: ValueConditionMap;

	constructor(
		/** Conditions to perform a logical comparison with */
		conditionArgs: QueryConditions,
	) {
		super();

		const conditions = new Map<ConditionId, QueryCondition>();

		const valueConditions = {
			eq: new Map<ConditionColumnLikeId, Array<EqualityCondition>>(),
			gt: new Map<ConditionColumnLikeId, Array<GreaterThanCondition>>(),
			inArray: new Map<ConditionColumnLikeId, Array<InArrayCondition>>(),
			isNull: new Map<ConditionColumnLikeId, Array<IsNullCondition>>(),
			like: new Map<ConditionColumnLikeId, Array<LikeCondition>>(),
			lt: new Map<ConditionColumnLikeId, Array<LessThanCondition>>(),
			range: new Map<
				ConditionColumnLikeId,
				Array<FullyBoundedRangeCondition>
			>(),
		};

		const nonValueConditions = {
			and: new Map<ConditionId, AndCondition>(),
			not: new Map<ConditionId, NotCondition>(),
			or: new Map<ConditionId, OrCondition>(),
		};

		for (const condition of conditionArgs) {
			switch (condition.type) {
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
		return `${this.idPrefix_}_conditionIds:[${[...this.conditions_.keys()].join("_")}]`;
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

interface HasColumnLike {
	readonly columnLikeId_: ConditionColumnLikeId;
}

abstract class _ValueComparisonCondition
	extends BaseCondition
	implements HasColumnLike
{
	readonly columnLikeId_: ConditionColumnLikeId;
	readonly valueId_: ConditionValueId;

	constructor(
		/** Column to make the comparison with */
		readonly columnLike_: ColumnLike,

		/** A sortable value to make the comparison */
		readonly value_: AdapterSortableValue,
	) {
		super();

		this.columnLikeId_ = getIdFromColumnLike(this.columnLike_);
		this.valueId_ =
			`value:[${getIdFromAdapterSortableValue(this.value_)}]` as ConditionValueId;
	}

	/** Compares the given value with the internal one in the condition and returns true if the given value satisfies the condition, else false */
	abstract eval(val: AdapterSortableValue): boolean;

	protected override getId_(): string {
		return `${this.idPrefix_}_${this.columnLikeId_}_${this.valueId_}`;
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
		return `${this.idPrefix_}_${this.columnLikeId_}_${this.valueId_}_inclusive:[${this.inclusive_}]`;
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
		override readonly value_: AdapterSortableValue[],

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
		return `${this.idPrefix_}_${this.columnLikeId_}_${this.valueId_}_negated:[${this.negated}]`;
	}
}

export class LikeCondition
	extends _ValueComparisonCondition
	implements IsNegatableCondition, HasColumnLike
{
	override readonly type = "like";

	constructor(
		/** Column to make the comparison with */
		columnLike_: ColumnLike,

		/** Arbitrary regex for string matching. The source is reused as the comparison value. */
		readonly regex_: RegExp,

		readonly negated = false,
	) {
		super(columnLike_, regex_.source);
	}

	override eval(val: AdapterSortableValue): boolean {
		if (typeof val !== "string") return false;

		return this.negated !== this.regex_.test(val);
	}

	protected override getId_(): string {
		return `${this.idPrefix_}_${this.columnLikeId_}_${this.valueId_}_negated:[${this.negated}]`;
	}
}

export class IsNullCondition
	extends BaseCondition
	implements IsNegatableCondition, HasColumnLike
{
	override readonly type = "isNull";
	readonly columnLikeId_: ConditionColumnLikeId;

	constructor(
		/** Column to make the comparison with */
		readonly columnLike_: ColumnLike,

		readonly negated = false,
	) {
		super();

		this.columnLikeId_ = getIdFromColumnLike(this.columnLike_);
	}

	eval(val: AdapterSortableValue | null): boolean {
		return this.negated !== (val === null);
	}

	protected override getId_(): string {
		return `${this.idPrefix_}_${this.columnLikeId_}_negated:[${this.negated}]`;
	}
}

export class NotCondition extends BaseCondition {
	override readonly type = "not";

	constructor(readonly condition_: QueryCondition) {
		super();
	}

	protected override getId_(): string {
		return `${this.idPrefix_}_${this.condition_.id}`;
	}
}

export class FullyBoundedRangeCondition
	extends BaseCondition
	implements HasColumnLike
{
	readonly columnLike_: ColumnLike;
	readonly columnLikeId_: ConditionColumnLikeId;
	readonly min_: RangeBoundary;
	readonly max_: RangeBoundary;

	override readonly type = "range";

	constructor(
		gtCondition: GreaterThanCondition,
		ltCondition: LessThanCondition,
	) {
		super();

		const gtConditionColumnLikeId = getIdFromColumnLike(
			gtCondition.columnLike_,
		);
		const ltConditionColumnLikeId = getIdFromColumnLike(
			ltCondition.columnLike_,
		);

		if (gtConditionColumnLikeId !== ltConditionColumnLikeId)
			throw new DrizzlidbError({
				code: DrizzlidbErrorCodeEnum.InvalidQuery,
				message: `Expected same columns (and paths). Got: ${gtConditionColumnLikeId} & ${ltConditionColumnLikeId}`,
			});

		if (compareSortableValues(gtCondition.value_, ltCondition.value_) > 0)
			throw new DrizzlidbError({
				code: DrizzlidbErrorCodeEnum.InvalidQuery,
				message: `Expected value "${gtCondition.value_}" of greater-than condition "${gtCondition.id}" to be less than value "${ltCondition.value_}" of lesser-than condition "${ltCondition.id}"`,
			});

		this.columnLike_ = gtCondition.columnLike_;
		this.columnLikeId_ = getIdFromColumnLike(this.columnLike_);

		// If it's shaped like a duck, it's a duck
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
		return `${this.idPrefix_}_${getIdFromColumnLike(this.columnLike_)}_max:[${FullyBoundedRangeCondition.getRangeBoundaryId_(this.max_)}]_min:[${FullyBoundedRangeCondition.getRangeBoundaryId_(this.min_)}]`;
	}
}

export type ValueComparisonCondition =
	| EqualityCondition
	| GreaterThanCondition
	| LessThanCondition
	| InArrayCondition
	| LikeCondition
	| FullyBoundedRangeCondition
	| IsNullCondition;

export type LogicalComparisonCondition = AndCondition | OrCondition;

/** Any condition class used in query building */
export type QueryCondition =
	| LogicalComparisonCondition
	| ValueComparisonCondition
	| NotCondition;
export type QueryConditions = ReadonlyArray<QueryCondition>;

type InvalidValueComparisonType<TInvalidType> =
	CreateDrizzlidbErrorMessage<`The value '${TInvalidType & string}' cannot be used for comparison since it lacks sensible sortable semantics`>;

const eq = function <
	const TColumnLike extends ColumnLike,
	const TValue extends
		InferOutputTypeFromColumnLike<TColumnLike> = InferOutputTypeFromColumnLike<TColumnLike>,
>(
	this: TValue extends AdapterSortableValue
		? void
		: InvalidValueComparisonType<TValue>,
	columnLike: TColumnLike,
	value: TValue,
): EqualityCondition {
	return new EqualityCondition(columnLike, value as AdapterSortableValue);
};

const gt = function <
	const TColumnLike extends ColumnLike,
	const TValue extends
		InferOutputTypeFromColumnLike<TColumnLike> = InferOutputTypeFromColumnLike<TColumnLike>,
>(
	this: TValue extends AdapterSortableValue
		? void
		: InvalidValueComparisonType<TValue>,
	columnLike: TColumnLike,
	value: TValue,
): GreaterThanCondition {
	return new GreaterThanCondition(
		columnLike,
		value as AdapterSortableValue,
		false,
	);
};

const gte = function <
	const TColumnLike extends ColumnLike,
	const TValue extends
		InferOutputTypeFromColumnLike<TColumnLike> = InferOutputTypeFromColumnLike<TColumnLike>,
>(
	this: TValue extends AdapterSortableValue
		? void
		: InvalidValueComparisonType<TValue>,
	columnLike: TColumnLike,
	value: TValue,
): GreaterThanCondition {
	return new GreaterThanCondition(
		columnLike,
		value as AdapterSortableValue,
		true,
	);
};

const lt = function <
	const TColumnLike extends ColumnLike,
	const TValue extends
		InferOutputTypeFromColumnLike<TColumnLike> = InferOutputTypeFromColumnLike<TColumnLike>,
>(
	this: TValue extends AdapterSortableValue
		? void
		: InvalidValueComparisonType<TValue>,
	columnLike: TColumnLike,
	value: TValue,
): LessThanCondition {
	return new LessThanCondition(
		columnLike,
		value as AdapterSortableValue,
		false,
	);
};

const lte = function <
	const TColumnLike extends ColumnLike,
	const TValue extends
		InferOutputTypeFromColumnLike<TColumnLike> = InferOutputTypeFromColumnLike<TColumnLike>,
>(
	this: TValue extends AdapterSortableValue
		? void
		: InvalidValueComparisonType<TValue>,
	columnLike: TColumnLike,
	value: TValue,
): LessThanCondition {
	return new LessThanCondition(columnLike, value as AdapterSortableValue, true);
};

const inArray = function <
	const TColumnLike extends ColumnLike,
	const TValue extends
		InferOutputTypeFromColumnLike<TColumnLike> = InferOutputTypeFromColumnLike<TColumnLike>,
>(
	this: TValue extends AdapterSortableValue
		? void
		: InvalidValueComparisonType<TValue>,
	columnLike: TColumnLike,
	value: [TValue, ...TValue[]],
): InArrayCondition {
	return new InArrayCondition(columnLike, value as AdapterSortableValue[]);
};

const isNull = <const TColumnLike extends ColumnLike>(
	columnLike: TColumnLike,
): IsNullCondition => new IsNullCondition(columnLike);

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
		throw new DrizzlidbError({
			code: DrizzlidbErrorCodeEnum.InvalidQuery,
			message: `Expected a prefix string pattern, got: ${str}`,
		});

	return prefix;
};

/** Supports an SQL-style prefix match string since that's the easiest and least expensive pattern to convert to a fully bounded ranged scan */
type StringComparisonPattern = `${string}%` | RegExp;

/** Case sensitive string comparison.
 *
 * NOTE: If given a regexp that ignores case sensitivity, it follows the regex's rule.
 */
const like = <const TColumnLike extends ColumnLike>(
	columnLike: TColumnLike,
	pattern: StringComparisonPattern,
): AndCondition | LikeCondition => {
	if (pattern instanceof RegExp) return new LikeCondition(columnLike, pattern);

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
 * NOTE: If given a regexp that enforces case sensitivity, it follows the regex's rule.
 */
const ilike = <const TColumnLike extends ColumnLike>(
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
