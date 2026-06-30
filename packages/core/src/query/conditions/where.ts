import {
	type AdapterValidKey,
	compareAdapterKeys,
	type GetTypeAtPathInObject,
	getIdFromAdapterKey,
} from "@repo/adapter/shared";
import { DrizzlidbError, DrizzlidbErrorCodeEnum } from "@repo/error";
import type { Tagged } from "type-fest";
import { Column } from "../../column/base";
import type { InferColumnSelectType as _InferColumnSelectType } from "../../column/shared/types/column-helpers";
import { getAllUpperAndLowerCaseCombinations } from "../../shared/util";
import {
	type AnyQueryArgColumn,
	path,
	type QueryArgColumnWithPath,
} from "../shared/utils";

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

const getIdFromColumnLike = (
	columnLike: AnyQueryArgColumn,
): ConditionColumnLikeId =>
	(columnLike instanceof Column
		? columnLike.id
		: `${columnLike.column.id}_path:[${columnLike.path}]`) as ConditionColumnLikeId;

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
	readonly conditions: ConditionMap;

	/** Other condition types.
	 *
	 * This exists so it's easier to reconstruct the entire map of conditions from `valueConditions` and `nonValueConditions`.
	 */
	readonly nonValueConditions: NonValueConditionMap;
	/** Logical grouping of value comparison condition types since they will be accessed frequently when normalizing. */
	readonly valueConditions: ValueConditionMap;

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
					//@ts-expect-error Typescript can't narrow it properly but this is logically alright
					nonValueConditions[condition.type].set(condition.id, condition);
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

	protected static _from<TCtor extends typeof _LogicalComparisonCondition>(
		valueConditions: PartialValueConditionMap,
		nonValueConditions: PartialNonValueConditionMap,
		ctor: TCtor,
	): InstanceType<TCtor> {
		//@ts-expect-error Should be allowed to construct abstract classes in static methods
		return new ctor([
			..._LogicalComparisonCondition.#turnNonValueConditionsToIterable(
				nonValueConditions,
			),
			..._LogicalComparisonCondition.#turnValueConditionsToIterable(
				valueConditions,
			),
		]);
	}

	static *#turnNonValueConditionsToIterable(
		valueConditions: PartialNonValueConditionMap,
	): Generator<QueryCondition> {
		let key: keyof typeof valueConditions;

		for (key in valueConditions) {
			const conditionMap = valueConditions[key]?.values() ?? [];

			yield* conditionMap;
		}
	}

	static *#turnValueConditionsToIterable(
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

	protected override _getId(): string {
		return `${this._idPrefix}_conditionIds:[${[...this.conditions.keys()].join("_")}]`;
	}
}

export class AndCondition extends _LogicalComparisonCondition {
	override readonly type = "and";

	static from(
		valueConditions: PartialValueConditionMap,
		nonValueConditions: PartialNonValueConditionMap,
	): AndCondition {
		return AndCondition._from(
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
		return OrCondition._from(valueConditions, nonValueConditions, OrCondition);
	}
}

interface HasColumnLike {
	readonly columnLikeId: ConditionColumnLikeId;
}

abstract class _ValueComparisonCondition
	extends BaseCondition
	implements HasColumnLike
{
	readonly columnLikeId: ConditionColumnLikeId;
	readonly valueId: ConditionValueId;

	constructor(
		/** Column to make the comparison with */
		readonly columnLike: AnyQueryArgColumn,

		/** A sortable value to make the comparison */
		readonly value: AdapterValidKey,
	) {
		super();

		this.columnLikeId = getIdFromColumnLike(this.columnLike);
		this.valueId =
			`value:[${getIdFromAdapterKey(this.value)}]` as ConditionValueId;
	}

	/** Compares the given value with the internal one in the condition and returns true if the given value satisfies the condition, else false */
	abstract eval(val: AdapterValidKey): boolean;

	protected override _getId(): string {
		return `${this._idPrefix}_${this.columnLikeId}_${this.valueId}`;
	}
}

export class EqualityCondition extends _ValueComparisonCondition {
	override readonly type = "eq";

	override eval(val: AdapterValidKey): boolean {
		return compareAdapterKeys(val, this.value) === 0;
	}
}

interface RangeBoundary {
	/** If `true`, includes the given value in the range (`gte` / `lte) else excludes it (`gt` / `lt`) */
	inclusive: boolean;
	value: AdapterValidKey;
}

abstract class PartiallyBoundedRangeCondition
	extends _ValueComparisonCondition
	implements RangeBoundary
{
	constructor(
		columnLike: AnyQueryArgColumn,

		value: AdapterValidKey,

		readonly inclusive: boolean,
	) {
		super(columnLike, value);
	}

	protected override _getId(): string {
		return `${this._idPrefix}_${this.columnLikeId}_${this.valueId}_inclusive:[${this.inclusive}]`;
	}
}

export class GreaterThanCondition extends PartiallyBoundedRangeCondition {
	override readonly type = "gt";

	override eval(val: AdapterValidKey): boolean {
		const comparison = compareAdapterKeys(val, this.value);

		return this.inclusive ? comparison >= 0 : comparison > 0;
	}
}

export class LessThanCondition extends PartiallyBoundedRangeCondition {
	override readonly type = "lt";

	override eval(val: AdapterValidKey): boolean {
		const comparison = compareAdapterKeys(val, this.value);

		return this.inclusive ? comparison <= 0 : comparison < 0;
	}
}

export class InArrayCondition
	extends _ValueComparisonCondition
	implements IsNegatableCondition
{
	override readonly type = "inArray";

	constructor(
		/** Column to make the comparison with */
		columnLike: AnyQueryArgColumn,

		/** An array of values to make the comparison */
		override readonly value: AdapterValidKey[],

		readonly negated = false,
	) {
		super(columnLike, value);
	}

	override eval(val: AdapterValidKey): boolean {
		return (
			this.negated !==
			this.value.some(
				(comparisonValue) => compareAdapterKeys(val, comparisonValue) === 0,
			)
		);
	}

	protected override _getId(): string {
		return `${this._idPrefix}_${this.columnLikeId}_${this.valueId}_negated:[${this.negated}]`;
	}
}

export class LikeCondition
	extends _ValueComparisonCondition
	implements IsNegatableCondition, HasColumnLike
{
	override readonly type = "like";

	constructor(
		/** Column to make the comparison with */
		columnLike: AnyQueryArgColumn,

		/** Arbitrary regex for string matching. The source is reused as the comparison value. */
		readonly regex: RegExp,

		readonly negated = false,
	) {
		super(columnLike, regex.source);
	}

	override eval(val: AdapterValidKey): boolean {
		if (typeof val !== "string") return false;

		return this.negated !== this.regex.test(val);
	}

	protected override _getId(): string {
		return `${this._idPrefix}_${this.columnLikeId}_${this.valueId}_negated:[${this.negated}]`;
	}
}

export class IsNullCondition
	extends BaseCondition
	implements IsNegatableCondition, HasColumnLike
{
	override readonly type = "isNull";
	readonly columnLikeId: ConditionColumnLikeId;

	constructor(
		/** Column to make the comparison with */
		readonly columnLike: AnyQueryArgColumn,

		readonly negated = false,
	) {
		super();

		this.columnLikeId = getIdFromColumnLike(this.columnLike);
	}

	eval(val: AdapterValidKey | null): boolean {
		return this.negated !== (val === null);
	}

	protected override _getId(): string {
		return `${this._idPrefix}_${this.columnLikeId}_negated:[${this.negated}]`;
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
	readonly columnLikeId: ConditionColumnLikeId;
	readonly min: RangeBoundary;
	readonly max: RangeBoundary;

	override readonly type = "range";

	constructor(
		gtCondition: GreaterThanCondition,
		ltCondition: LessThanCondition,
	) {
		super();

		const gtConditionColumnLikeId = getIdFromColumnLike(gtCondition.columnLike);
		const ltConditionColumnLikeId = getIdFromColumnLike(ltCondition.columnLike);

		if (gtConditionColumnLikeId !== ltConditionColumnLikeId)
			throw new DrizzlidbError({
				code: DrizzlidbErrorCodeEnum.InvalidQuery,
				message: `Expected same columns (and paths). Got: ${gtConditionColumnLikeId} & ${ltConditionColumnLikeId}`,
			});

		if (compareAdapterKeys(gtCondition.value, ltCondition.value) > 0)
			throw new DrizzlidbError({
				code: DrizzlidbErrorCodeEnum.InvalidQuery,
				message: `Expected value "${gtCondition.value}" of greater-than condition "${gtCondition.id}" to be less than value "${ltCondition.value}" of lesser-than condition "${ltCondition.id}"`,
			});

		this.columnLike = gtCondition.columnLike;
		this.columnLikeId = getIdFromColumnLike(this.columnLike);

		// If it's shaped like a duck, it's a duck
		this.min = gtCondition;
		this.max = ltCondition;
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

	eval(val: AdapterValidKey): boolean {
		const minComparison = compareAdapterKeys(val, this.min.value);
		const maxComparison = compareAdapterKeys(val, this.max.value);

		const satisfiesMin = this.min.inclusive
			? minComparison >= 0
			: minComparison > 0;
		const satisfiesMax = this.max.inclusive
			? maxComparison <= 0
			: maxComparison < 0;

		return satisfiesMin && satisfiesMax;
	}

	static #getRangeBoundaryId({ inclusive, value }: RangeBoundary): string {
		return `value:[${getIdFromAdapterKey(value)}]_inclusive:[${inclusive}]`;
	}

	protected override _getId(): string {
		return `${this._idPrefix}_${getIdFromColumnLike(this.columnLike)}_max:[${FullyBoundedRangeCondition.#getRangeBoundaryId(this.max)}]_min:[${FullyBoundedRangeCondition.#getRangeBoundaryId(this.min)}]`;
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

type InferColumnSelectType<TColumnLike extends AnyQueryArgColumn> =
	TColumnLike extends Column
		? _InferColumnSelectType<TColumnLike>
		: TColumnLike extends QueryArgColumnWithPath
			? GetTypeAtPathInObject<
					_InferColumnSelectType<TColumnLike["column"]>,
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

const isNull = <const TColumnLike extends AnyQueryArgColumn>(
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
	path,
} as const;
export type QueryConditionMethods = typeof QueryConditionMethods;
