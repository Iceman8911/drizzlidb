import type { Tagged } from "type-fest";
import {
	type AdapterSortableValue,
	type AdapterValidKey,
	compareSortableValues,
	getIdFromAdapterSortableValue,
	getValueAtKeyPathInObject,
	isSortableAdapterValue,
	isValidAdapterKey,
} from "@/adapter/shared";
import type { ArrayColumn } from "@/column/array";
import type {
	ColumnLike,
	DoesColumnLikeHaveOrderingSemantics,
	GetColumnFromColumnLike,
	InferOutputTypeFromColumnLike,
} from "@/column/shared/column-like";
import { type CreateDrizzlidbErrorMessage, DrizzlidbError } from "@/error";
import { createInternalError, createInvalidQueryError } from "@/shared/error";
import type { AtLeastOne, GenericObject, Satisfies } from "@/shared/types/util";
import {
	type Column,
	type ColumnLikeId,
	getColumnFromColumnLike,
	getFullKeyPathFromColumnLike,
	getIdFromColumnLike,
	isColumnLikeIndexable,
} from "../../column/base";
import {
	assertAtLeastOne,
	getAllUpperAndLowerCaseCombinations,
	getRandomUuid,
	getValueTypeName,
	isArray,
	isNotUndefined,
} from "../../shared/util";

export type ConditionId = Tagged<string, "condition-id">;
export type ConditionValueId = Tagged<string, "condition-value-id">;

type ValueComparisonConditionType =
	| "gt"
	| "lt"
	| "eq"
	| "range"
	| "like"
	| "inArray"
	| "isNull"
	| "custom"
	| "has"
	| "hasGt"
	| "hasLt"
	| "hasBetween";

type NonValueComparisonConditionType = "and" | "or" | "not";

type ConditionType =
	| ValueComparisonConditionType
	| NonValueComparisonConditionType;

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

	/** Compares the given value with the internal one in the condition and returns true if the given value satisfies the condition, else false */
	abstract eval(val: AdapterSortableValue): boolean;

	/** For in-memory filtering of rows.
	 *
	 * Default impl extracts the column value and delegates to `eval`, returning `false` for non-sortable values. Negatable conditions and conditions whose `eval` accepts non-sortable values (like/isNull/custom) MUST override this lest the guard otherwise breaks negation (a non-match must flip to `true`). */
	abstract evalRow(row: GenericObject): boolean;
}

const getValueInRowForCondition = (
	row: GenericObject,
	condition: ConditionWithAnyColumnLike,
) =>
	getValueAtKeyPathInObject(
		row,
		getFullKeyPathFromColumnLike(condition.columnLike_),
	);

abstract class ConditionWithAnyColumnLike extends BaseCondition {
	readonly columnLikeId_: ColumnLikeId;

	constructor(
		/** Column-like to make the comparison with */
		readonly columnLike_: ColumnLike,
	) {
		super();

		this.columnLikeId_ = getIdFromColumnLike(columnLike_);
	}

	override evalRow(row: GenericObject): boolean {
		const valueInRow = getValueInRowForCondition(row, this);

		return isSortableAdapterValue(valueInRow) && this.eval(valueInRow);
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
		range: RangeCondition;
		has: HasCondition;
		hasGt: HasGreaterThanCondition;
		hasLt: HasLessThanCondition;
		hasBetween: HasBetweenCondition;
	},
	Record<ValueComparisonConditionType, ValueComparisonCondition>
>;

type CreateValueComparisonConditionMap<TMode extends "readonly" | "writable"> =
	"readonly" extends TMode
		? {
				readonly [K in keyof ValueComparisonConditionTypeToClass]: ReadonlyMap<
					ColumnLikeId,
					ReadonlyArray<ValueComparisonConditionTypeToClass[K]>
				>;
			}
		: {
				[K in keyof ValueComparisonConditionTypeToClass]: Map<
					ColumnLikeId,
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
			has: new Map(),
			hasBetween: new Map(),
			hasGt: new Map(),
			hasLt: new Map(),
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
				case "range":
				case "has":
				case "hasGt":
				case "hasLt":
				case "hasBetween": {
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

	eval(val: AdapterSortableValue): boolean {
		for (const [_, subCondition] of this.conditions_) {
			if (!subCondition.eval(val)) return false;
		}

		return true;
	}

	evalRow(row: GenericObject): boolean {
		for (const [_, subCondition] of this.conditions_) {
			if (!subCondition.evalRow(row)) return false;
		}

		return true;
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

	eval(val: AdapterSortableValue): boolean {
		for (const [_, subCondition] of this.conditions_) {
			if (subCondition.eval(val)) return true;
		}

		return false;
	}

	evalRow(row: GenericObject): boolean {
		for (const [_, subCondition] of this.conditions_) {
			if (subCondition.evalRow(row)) return true;
		}

		return false;
	}
}

const createUnsupportedAdapterValidKeyError = (
	value: unknown,
	column: Column,
) =>
	createInternalError(
		`The value '${value}' of type '${getValueTypeName(value)}' for column '${column.name}' cannot be converted to a valid adapter key`,
	);

abstract class _ValueComparisonCondition extends ConditionWithSortableColumnLike {
	readonly valueId_: ConditionValueId;
	protected queryKeyCache_: AdapterValidKey | undefined;

	constructor(
		columnLike_: ColumnLike,

		/** A sortable value to make the comparison */
		readonly value_: AdapterSortableValue,
	) {
		super(columnLike_);

		this.valueId_ =
			`value:[${getIdFromAdapterSortableValue(this.value_)}]` as ConditionValueId;
	}

	/** Returns the query-compatible form of the stored value */
	get queryKey_(): AdapterValidKey {
		const { columnLike_, queryKeyCache_, value_ } = this;

		if (isNotUndefined(queryKeyCache_)) return queryKeyCache_;

		const column = getColumnFromColumnLike(columnLike_);

		const converted = column["~onInsert"](value_);

		if (!isValidAdapterKey(converted))
			throw createUnsupportedAdapterValidKeyError(value_, column);

		this.queryKeyCache_ = converted;

		return converted;
	}

	protected override getId_(): string {
		return `${this.columnLikeId_}_${this.valueId_}`;
	}
}

abstract class _EqualityCondition extends _ValueComparisonCondition {
	override eval(val: AdapterSortableValue): boolean {
		return compareSortableValues(val, this.value_) === 0;
	}
}

export class EqualityCondition extends _EqualityCondition {
	override readonly type = "eq";
}

interface RangeBoundary {
	/** If `true`, includes the given value in the range (`gte` / `lte) else excludes it (`gt` / `lt`) */
	inclusive_: boolean;
	queryKey_: AdapterValidKey;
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

abstract class _GreaterThanCondition extends PartiallyBoundedRangeCondition {
	override eval(val: AdapterSortableValue): boolean {
		const comparison = compareSortableValues(val, this.value_);

		return this.inclusive_ ? comparison >= 0 : comparison > 0;
	}
}

export class GreaterThanCondition extends _GreaterThanCondition {
	override readonly type = "gt";
}

abstract class _LessThanCondition extends PartiallyBoundedRangeCondition {
	override eval(val: AdapterSortableValue): boolean {
		const comparison = compareSortableValues(val, this.value_);

		return this.inclusive_ ? comparison <= 0 : comparison < 0;
	}
}

export class LessThanCondition extends _LessThanCondition {
	override readonly type = "lt";
}

export class InArrayCondition
	extends _ValueComparisonCondition
	implements IsNegatableCondition
{
	override readonly type = "inArray";
	protected override queryKeyCache_: AtLeastOne<AdapterValidKey> | undefined;

	constructor(
		/** Column to make the comparison with */
		columnLike_: ColumnLike,

		/** An array of values to make the comparison */
		override readonly value_: AtLeastOne<AdapterSortableValue>,

		readonly negated = false,
	) {
		super(columnLike_, assertAtLeastOne(value_));
	}

	override get queryKey_(): AtLeastOne<AdapterValidKey> {
		const { columnLike_, queryKeyCache_, value_ } = this;

		if (isNotUndefined(queryKeyCache_)) return queryKeyCache_;

		const column = getColumnFromColumnLike(columnLike_);

		const convertedValues: AtLeastOne<AdapterValidKey> = value_.map((val) => {
			const converted = column["~onInsert"](val);

			if (!isValidAdapterKey(converted))
				throw createUnsupportedAdapterValidKeyError(value_, column);
			return converted;
		}) as never;

		this.queryKeyCache_ = convertedValues;

		return convertedValues;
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

	override eval(val: unknown): boolean {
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

	override evalRow(row: GenericObject): boolean {
		return this.negated !== (getValueInRowForCondition(row, this) === null);
	}

	protected override getId_(): string {
		return `${this.columnLikeId_}_negated:[${this.negated}]`;
	}
}

/** Very special condition that should not be called directly before normalization or smth */
export class NotCondition extends BaseCondition {
	override readonly type = "not";

	constructor(readonly condition_: QueryCondition) {
		super();
	}

	protected override getId_(): string {
		return `${this.condition_.id}`;
	}

	eval(val: AdapterSortableValue): boolean {
		return !this.condition_.eval(val);
	}

	evalRow(row: GenericObject): boolean {
		return !this.condition_.evalRow(row);
	}
}

const getRangeBoundaryId = ({ inclusive_, value_ }: RangeBoundary): string => {
	return `value:[${getIdFromAdapterSortableValue(value_)}]_inclusive:[${inclusive_}]`;
};

abstract class _RangeCondition extends ConditionWithSortableColumnLike {
	readonly min_: _GreaterThanCondition;
	readonly max_: _LessThanCondition;

	constructor(
		gtCondition: _GreaterThanCondition,
		ltCondition: _LessThanCondition,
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

	protected override getId_(): string {
		return `${getIdFromColumnLike(this.columnLike_)}_max:[${getRangeBoundaryId(this.max_)}]_min:[${getRangeBoundaryId(this.min_)}]`;
	}
}

export class RangeCondition extends _RangeCondition {
	override readonly type = "range";

	constructor(
		gtCondition: GreaterThanCondition,
		ltCondition: LessThanCondition,
	) {
		super(gtCondition, ltCondition);
		return;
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
}

type CustomConditionCallback<TArgument = unknown> = (
	value: TArgument,
) => boolean;

export class CustomCondition
	extends ConditionWithAnyColumnLike
	implements IsNegatableCondition
{
	override readonly type = "custom";

	/** Sure this makes every instance unique, even if they have the same callbacks, however, Function.toString() fails for closures (i.e `const f => n => v => v > n; and(custom(c, f(1)), custom(c, f(2)))`, so it's better to be conservative than not. This is an escape hatch anyway */
	private instanceId_ = getRandomUuid();

	constructor(
		columnLike_: ColumnLike,
		readonly callback_: CustomConditionCallback,
		readonly negated = false,
	) {
		super(columnLike_);
	}

	eval(val: unknown): boolean {
		return this.negated !== this.callback_(val);
	}

	override evalRow(row: GenericObject): boolean {
		return this.eval(getValueInRowForCondition(row, this));
	}

	protected override getId_(): string {
		return `${this.columnLikeId_}_callback:[${this.instanceId_}]`;
	}
}

const evaluateConditionInHasContext = (
	rowArrayValue: AdapterSortableValue,
	evaluate: (rowElement: AdapterSortableValue) => boolean,
	negated: boolean,
): boolean =>
	// All `has*` conditions assume that array columns so `conditionValue` should be an array
	isArray(rowArrayValue) ? negated !== rowArrayValue.some(evaluate) : false;

/** Here the value isn't known from the row so we validate just to be sure */
const evaluateConditionForRowInHasContext = (
	rowArrayValue: unknown,
	evaluate: (rowElement: AdapterSortableValue) => boolean,
	negated: boolean,
): boolean =>
	// All `has*` conditions assume that array columns so `conditionValue` should be an array
	isSortableAdapterValue(rowArrayValue)
		? evaluateConditionForRowInHasContext(rowArrayValue, evaluate, negated)
		: false;

export class HasCondition
	extends _EqualityCondition
	implements IsNegatableCondition
{
	override readonly type = "has";

	constructor(
		override readonly columnLike_: ArrayColumn,
		/** Since only array columns are allowed, we can guarantee the value is a valid key */
		override readonly value_: AdapterValidKey,
		readonly negated = false,
	) {
		super(columnLike_, value_);
	}

	override get queryKey_(): AdapterValidKey {
		return this.value_;
	}

	override eval(val: AdapterSortableValue): boolean {
		return evaluateConditionInHasContext(
			val,
			(v) => super.eval(v),
			this.negated,
		);
	}

	override evalRow(row: GenericObject): boolean {
		return evaluateConditionForRowInHasContext(
			getValueInRowForCondition(row, this),
			(v) => super.eval(v),
			this.negated,
		);
	}

	protected override getId_(): string {
		return `${this.columnLikeId_}_${this.valueId_}_negated:[${this.negated}]`;
	}
}

export class HasGreaterThanCondition
	extends _GreaterThanCondition
	implements IsNegatableCondition
{
	override readonly type = "hasGt";

	constructor(
		override readonly columnLike_: ArrayColumn,
		/** Since only array columns are allowed, we can guarantee the value is a valid key */
		override readonly value_: AdapterValidKey,
		inclusive_: boolean,
		readonly negated = false,
	) {
		super(columnLike_, value_, inclusive_);
	}

	override get queryKey_(): AdapterValidKey {
		return this.value_;
	}

	override eval(val: AdapterSortableValue): boolean {
		return evaluateConditionInHasContext(
			val,
			(v) => super.eval(v),
			this.negated,
		);
	}

	override evalRow(row: GenericObject): boolean {
		return evaluateConditionForRowInHasContext(
			getValueInRowForCondition(row, this),
			(v) => super.eval(v),
			this.negated,
		);
	}

	protected override getId_(): string {
		return `${this.columnLikeId_}_${this.valueId_}_inclusive:[${this.inclusive_}]_negated:[${this.negated}]`;
	}
}

export class HasLessThanCondition
	extends _LessThanCondition
	implements IsNegatableCondition
{
	override readonly type = "hasLt";

	constructor(
		override readonly columnLike_: ArrayColumn,
		/** Since only array columns are allowed, we can guarantee the value is a valid key */
		override readonly value_: AdapterValidKey,
		inclusive_: boolean,
		readonly negated = false,
	) {
		super(columnLike_, value_, inclusive_);
	}

	override get queryKey_(): AdapterValidKey {
		return this.value_;
	}

	override eval(val: AdapterSortableValue): boolean {
		return evaluateConditionInHasContext(
			val,
			(v) => super.eval(v),
			this.negated,
		);
	}

	override evalRow(row: GenericObject): boolean {
		return evaluateConditionForRowInHasContext(
			getValueInRowForCondition(row, this),
			(v) => super.eval(v),
			this.negated,
		);
	}

	protected override getId_(): string {
		return `${this.columnLikeId_}_${this.valueId_}_inclusive:[${this.inclusive_}]_negated:[${this.negated}]`;
	}
}

export class HasBetweenCondition
	extends _RangeCondition
	implements IsNegatableCondition
{
	override readonly columnLike_: ArrayColumn;
	override readonly type = "hasBetween";

	constructor(
		gtCondition: HasGreaterThanCondition,
		ltCondition: HasLessThanCondition,
		readonly negated = false,
	) {
		super(gtCondition, ltCondition);

		this.columnLike_ = gtCondition.columnLike_;
	}

	override eval(val: AdapterSortableValue): boolean {
		return evaluateConditionInHasContext(
			val,
			(v) => super.eval(v),
			this.negated,
		);
	}

	override evalRow(row: GenericObject): boolean {
		return evaluateConditionForRowInHasContext(
			getValueInRowForCondition(row, this),
			(v) => super.eval(v),
			this.negated,
		);
	}

	protected override getId_(): string {
		return `${this.columnLikeId_}_max:[${getRangeBoundaryId(this.max_)}]_min:[${getRangeBoundaryId(this.min_)}]_negated:[${this.negated}]`;
	}
}

export type EqualityishCondition = EqualityCondition | InArrayCondition;

export type RangeishCondition =
	| GreaterThanCondition
	| LessThanCondition
	| RangeCondition;

export type HasishCondition =
	| HasCondition
	| HasBetweenCondition
	| HasGreaterThanCondition
	| HasLessThanCondition;

export type ValueComparisonCondition =
	| EqualityishCondition
	| RangeishCondition
	| LikeCondition
	| IsNullCondition
	| CustomCondition
	| HasishCondition;

export type OtherValueComparisonCondition = Exclude<
	ValueComparisonCondition,
	EqualityishCondition | RangeishCondition | HasishCondition
>;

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
	return new InArrayCondition(columnLike, value as AtLeastOne<AdapterValidKey>);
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

type DoesColumnLikeStoreStringValue<TColumnLike extends ColumnLike> = // Nullable string columns should be allowed too
	NonNullable<InferOutputTypeFromColumnLike<TColumnLike>> extends string
		? true
		: false;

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

type InferElementTypeFromArrayColumn<TArrayColumn extends ArrayColumn> =
	NonNullable<InferOutputTypeFromColumnLike<TArrayColumn>> extends Array<
		infer TElement extends AdapterValidKey
	>
		? TElement
		: never;

/**
 * Checks if an array column contains a specific value.
 *
 * @param arrayColumn The array column
 * @param value Any value of equal type with possible elements in the column
 */
const has = <TArrayColumn extends ArrayColumn>(
	arrayColumn: TArrayColumn,
	value: InferElementTypeFromArrayColumn<TArrayColumn>,
): HasCondition => new HasCondition(arrayColumn, value);

/**
 * Checks if an array column contains any of the specified values.
 *
 * @param arrayColumn The array column
 * @param values Any values of equal type with elements in the column
 */
const hasAny = <TArrayColumn extends ArrayColumn>(
	arrayColumn: TArrayColumn,
	values: AtLeastOne<InferElementTypeFromArrayColumn<TArrayColumn>>,
): OrCondition =>
	new OrCondition(values.map((v) => new HasCondition(arrayColumn, v)));

/**
 * Checks if an array column contains all of the specified values.
 *
 * @param arrayColumn The array column
 * @param values Any values of equal type with elements in the column
 */
const hasAll = <TArrayColumn extends ArrayColumn>(
	arrayColumn: TArrayColumn,
	values: AtLeastOne<InferElementTypeFromArrayColumn<TArrayColumn>>,
): AndCondition =>
	new AndCondition(values.map((v) => new HasCondition(arrayColumn, v)));

/**
 * Checks if an array column contains an element greater than the specified value.
 *
 * @param arrayColumn The array column
 * @param value Any value of equal type with possible elements in the column
 */
const hasGt = <TArrayColumn extends ArrayColumn>(
	arrayColumn: TArrayColumn,
	value: InferElementTypeFromArrayColumn<TArrayColumn>,
): HasGreaterThanCondition =>
	new HasGreaterThanCondition(arrayColumn, value, false);

/**
 * Checks if an array column contains an element greater than or equal to the specified value.
 *
 * @param arrayColumn The array column
 * @param value Any value of equal type with possible elements in the column
 */
const hasGte = <TArrayColumn extends ArrayColumn>(
	arrayColumn: TArrayColumn,
	value: InferElementTypeFromArrayColumn<TArrayColumn>,
): HasGreaterThanCondition =>
	new HasGreaterThanCondition(arrayColumn, value, true);

/**
 * Checks if an array column contains an element less than the specified value.
 *
 * @param arrayColumn The array column
 * @param value Any value of equal type with possible elements in the column
 */
const hasLt = <TArrayColumn extends ArrayColumn>(
	arrayColumn: TArrayColumn,
	value: InferElementTypeFromArrayColumn<TArrayColumn>,
): HasLessThanCondition => new HasLessThanCondition(arrayColumn, value, false);

/**
 * Checks if an array column contains an element less than or equal to the specified value.
 *
 * @param arrayColumn The array column
 * @param value Any value of equal type with possible elements in the column
 */
const hasLte = <TArrayColumn extends ArrayColumn>(
	arrayColumn: TArrayColumn,
	value: InferElementTypeFromArrayColumn<TArrayColumn>,
): HasLessThanCondition => new HasLessThanCondition(arrayColumn, value, true);

/**
 * Checks if an array column contains an element within the specified range (inclusive of both bounds).
 *
 * @param arrayColumn The array column
 * @param minValue The minimum value of the range (inclusive)
 * @param maxValue The maximum value of the range (inclusive)
 */
const hasBetween = <TArrayColumn extends ArrayColumn>(
	arrayColumn: TArrayColumn,
	minValue: InferElementTypeFromArrayColumn<TArrayColumn>,
	maxValue: InferElementTypeFromArrayColumn<TArrayColumn>,
): HasBetweenCondition =>
	new HasBetweenCondition(
		hasGte(arrayColumn, minValue),
		hasLte(arrayColumn, maxValue),
	);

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
	has,
	hasAll,
	hasAny,
	hasBetween,
	hasGt,
	hasGte,
	hasLt,
	hasLte,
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
