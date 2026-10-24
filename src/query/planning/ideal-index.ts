import type { StorageKeyRange } from "@/adapter/base";
import { type AdapterValidKey, isValidAdapterKey } from "@/adapter/shared";
import {
	areColumnLikesEqual,
	Column,
	getColumnFromColumnLike,
} from "@/column/base";
import type { ColumnLike } from "@/column/shared/column-like";
import { DrizzlidbError } from "@/error";
import { createInternalError } from "@/shared/error";
import type { AtLeastOne } from "@/shared/types/util";
import { assertAtLeastOne, getValueTypeName, isArray } from "@/shared/util";
import {
	type AnyIdxBuilderResult,
	IdxBuilderTypeEnum,
	isIndexConventionallyUnique,
	type MultiEntryIdxBuilderResult,
} from "@/table/index-builder";
import {
	getRelevantIndexesForColumnLike,
	isAnyOtherColumnLikeInIndexNullable,
	isColumnLikeInIndex,
	isColumnLikeLeftmostInIndex,
	isColumnLikeNullable,
} from "@/table/index-util";
import type { AtLeastOneOrderByCondition } from "../conditions/order-by";
import type {
	AndCondition,
	CustomCondition,
	EqualityishCondition,
	HasishCondition,
	InArrayCondition,
	IsNullCondition,
	QueryCondition,
	RangeishCondition,
	ValueComparisonCondition,
} from "../conditions/where";
import { MAX_QUERY_RANGE_KEY, MIN_QUERY_RANGE_KEY } from "./constants";
import { doesIndexSatisfySorting } from "./sorting";

const { MultiEntry } = IdxBuilderTypeEnum;

const canConditionNotUseIndexesDirectly = (
	condition: QueryCondition,
): boolean => {
	switch (condition.type) {
		case "eq":
		case "gt":
		case "lt":
		case "range":
		case "like":
		// We can do smth special for isNull
		case "isNull":
			return false;
		case "custom":
		case "and":
		case "or":
		case "not":
			return true;
		case "inArray":
		case "has":
		case "hasBetween":
		case "hasGt":
		case "hasLt":
			return condition.negated;
	}
};

const canConditionMatchNullRows = (
	condition: QueryCondition,
): condition is IsNullCondition | CustomCondition =>
	condition.type === "custom" ||
	(condition.type === "isNull" && !condition.negated);

const getKeyDomainFromColumnLike = (
	columnLike: ColumnLike,
): ReadonlyArray<AdapterValidKey> => {
	// Non-columns aren't supported to have domains atm
	if (!(columnLike instanceof Column)) return [];

	const domain: AdapterValidKey[] = [];

	for (const domainMember of columnLike["~cfg"]?.enum ?? []) {
		// Gotta ensure all necessary conversions are applied
		const preparedDomainMember = columnLike["~onInsert"](domainMember);

		if (!isValidAdapterKey(preparedDomainMember))
			throw createInternalError(
				`'${preparedDomainMember}' of type '${getValueTypeName(preparedDomainMember)}' is not a valid adapter key`,
			);

		domain.push(preparedDomainMember);
	}

	return domain;
};

const assertArrayOfKeys = (
	key?: AdapterValidKey,
): ReadonlyArray<AdapterValidKey> => {
	if (!isArray(key))
		throw createInternalError(
			`Got '${key}' of type '${getValueTypeName(key)}'. Expected an array`,
		);

	return key;
};

type CompositeStatus = false | "leftmost" | "nonLeftmost";

/** With a given reference column-like, it determines whether the index is composite, and if so, whether said reference column-like is leftmost or not
 *
 * @returns `false` if the index is not composite, `leftmost` if the index is composite and the reference column-like is leftmost, `nonLeftmost` if the index is composite but the reference column-like is not leftmost
 * @throws {DrizzlidbError} if the reference column-like is not part of the index
 */
const getCompositeStatusOfIndex = (
	{ columnLikes }: AnyIdxBuilderResult,
	referenceColumnLike: ColumnLike,
): CompositeStatus => {
	if (columnLikes.length === 1) return false;

	for (let i = 0; i < columnLikes.length; i++) {
		// biome-ignore lint/style/noNonNullAssertion: <Bounded by loop>
		const columnLike = columnLikes[i]!;

		if (areColumnLikesEqual(referenceColumnLike, columnLike))
			return i === 0 ? "leftmost" : "nonLeftmost";
	}

	// This shouldn't really happen, hence the rather-sloppy error message
	throw createInternalError(`Column-like is not in index`);
};

// The best index for any given query condition is one that returns the results with the least (minimal/no filtering, direct querying, etc)

interface IdealIndexBase<TIndex extends AnyIdxBuilderResult> {
	/** The index to execute queries / scans on */
	index_: TIndex;
}

type NonMultiEntryIdx = Exclude<
	AnyIdxBuilderResult,
	MultiEntryIdxBuilderResult
>;

/** Can't directly be converted to a single / few set of ranges likely because the index is insufficient */
interface IdealIndexForScanOnly extends IdealIndexBase<NonMultiEntryIdx> {
	mode_: "scan";
}

type CompareIdealIndexes<TIdealIndex, TUndefined = undefined> = (
	refColumnLike: ColumnLike,
	challenger: TIdealIndex | TUndefined,
	existing: TIdealIndex | TUndefined,
	sortingConditions?: AtLeastOneOrderByCondition,
) => TIdealIndex | TUndefined;

/**
 * Ranking order
 *
 * - Non-composite key
 * - Composite key with the condition's column-like at leftmost with no other nullable column
 * - Composite key with the condition's column-like at any position and no other nullable column (the index must be scanned and filtered)
 *
 * NOTE: Conventionally unique indexes (primary key or unique secondary key) are prioritized since they allow us to infer some cardinalities
 */
const compareIdealIndexesForValueComparison: CompareIdealIndexes<
	AnyIdxBuilderResult,
	AnyIdxBuilderResult
> = (refColumnLike, challenger, existing, sortingConditions) => {
	const challengerCompositeStatus = getCompositeStatusOfIndex(
		challenger,
		refColumnLike,
	);
	const existingCompositeStatus = getCompositeStatusOfIndex(
		existing,
		refColumnLike,
	);

	// A directly-queryable index beats one that must be scanned + filtered
	if (challengerCompositeStatus !== existingCompositeStatus)
		return !challengerCompositeStatus
			? challenger
			: challengerCompositeStatus === "leftmost"
				? !existingCompositeStatus
					? existing
					: challenger
				: existing;

	// Row sets are identical across valid candidates, so preferring one that satisfies the requested sorting trades nothing away for a free sort
	if (sortingConditions) {
		const doesChallengerSatisfySorting = doesIndexSatisfySorting(
			sortingConditions,
			challenger,
		);
		const doesExistingSatisfySorting = doesIndexSatisfySorting(
			sortingConditions,
			existing,
		);

		if (doesChallengerSatisfySorting !== doesExistingSatisfySorting)
			return doesChallengerSatisfySorting ? challenger : existing;
	}

	// We prefer unique indexes (primary key or unique) since they directly allow us to infer some cardinalities
	if (
		challenger.type !== existing.type &&
		challenger.type !== MultiEntry &&
		existing.type !== MultiEntry
	)
		return isIndexConventionallyUnique(challenger) ? challenger : existing;

	return existing;
};

type GetIdealIndexForValueComparison<
	TCondition extends QueryCondition,
	TIdealIndex,
> = (
	condition: TCondition,
	sortingConditions?: AtLeastOneOrderByCondition,
) => TIdealIndex | undefined;

/** Each element is an array representing the union of multiple valid adapter keys.
 *
 * This will eventually, be combined into an array of adapter keys that should be queried together, cartesian product style
 */
type PositionalKeyCandidates = ReadonlyArray<ReadonlyArray<AdapterValidKey>>;

/** If the number of catersian combinations exceeds this amount (the max amount of allowed queries), then we give up and fallback to a scan */
const MAX_ENUMERATED_COMPOSITE_KEYS = 50;

interface _IdealIndexForEqualityish extends IdealIndexBase<NonMultiEntryIdx> {
	/** At least one key that will be used to query against the given index.
	 *
	 * If this has more than a single key, union the results of the queries.
	 */
	keys_: AtLeastOne<AdapterValidKey>;

	mode_: "query";
}
type IdealIndexForEqualityish =
	| _IdealIndexForEqualityish
	| IdealIndexForScanOnly;

/**
 * NOTE: Assumes that the index column-likes will always contain the column-like of the given condition, and said index column-likes are not disqualified by nullability
 */
const _collectPositionalKeyCandidates = (
	condition: EqualityishCondition,
	indexColumnLikes: AtLeastOne<ColumnLike>,
): PositionalKeyCandidates | undefined => {
	const candidates: ReadonlyArray<AdapterValidKey>[] = [];

	let enumeratedKeyCount = 1;

	for (const indexColumnLike of indexColumnLikes) {
		// Too many queries to make, so give up for a full scan strategy
		if (enumeratedKeyCount > MAX_ENUMERATED_COMPOSITE_KEYS) return;

		// We've reached the 'terminal' column-like and don't care about any successive ones
		if (areColumnLikesEqual(condition.columnLike_, indexColumnLike)) {
			let terminalKeys: ReadonlyArray<AdapterValidKey>;

			if (condition.type === "eq") terminalKeys = [condition.queryKey_];
			else {
				terminalKeys = condition.queryKey_;
				// inArray requires multiple queries
				enumeratedKeyCount *= condition.queryKey_.length;
			}

			candidates.push(terminalKeys);

			break;
		}

		const domain = getKeyDomainFromColumnLike(indexColumnLike);

		if (!domain.length) return;

		candidates.push(domain);

		enumeratedKeyCount *= domain.length;
	}

	return candidates;
};

/**
 * Cartesian combination
 *
 * e.g
 *  - [["foo", "bar"]] -> ["foo", "bar"]
 * 	- [["foo", "bar"], [4]] -> [["foo", 4], ["bar", 4]]
 * 	- [["foo", "bar"], ["a", 6],  [4]] -> [["foo", "a", 4], ["foo", 6, 4], ["bar", "a", 4], ["bar", 6, 4]]
 * 	- [["foo"], ["a", 6],  ['bar', 4], [1]] -> [["foo", "a", 'bar', 1], ["foo", 'a', 4, 1], ["foo", 6, 'bar', 1], ["foo", 6, 4, 1]
 */
const _enumerateCompositesFromKeyCandidates = (
	candidates: PositionalKeyCandidates,
): ReadonlyArray<AdapterValidKey> =>
	candidates.length === 1
		? // biome-ignore lint/style/noNonNullAssertion: <guaranteed by check>
			candidates[0]!
		: // Typed as ReadonlyArray<Key> cus all of these will likely be composite
			candidates.reduce<ReadonlyArray<ReadonlyArray<AdapterValidKey>>>(
				(compositeKeys, candidateMembers) =>
					compositeKeys.length
						? // Append and expand each combination with each succesive union
							compositeKeys.flatMap((partialKey) =>
								candidateMembers.map((keyPart) => [...partialKey, keyPart]),
							)
						: // Seed the combinations with a list of the union members, rewrapped
							candidateMembers.map((keyPart) => [keyPart]),
				[],
			);

const getQueryKeysForEqualityish = (
	condition: EqualityishCondition,
	indexColumnLikes: AtLeastOne<ColumnLike>,
): AtLeastOne<AdapterValidKey> | undefined => {
	const candidates = _collectPositionalKeyCandidates(
		condition,
		indexColumnLikes,
	);

	if (!candidates) return;

	return assertAtLeastOne(_enumerateCompositesFromKeyCandidates(candidates));
};

const compareIdealIndexesForEqualityish: CompareIdealIndexes<
	IdealIndexForEqualityish
> = (refColumnLike, challenger, existing, sortingConditions) => {
	if (!challenger) return existing;
	if (!existing) return challenger;

	// Scans are the worst cases
	if (challenger.mode_ !== existing.mode_)
		return challenger.mode_ === "scan" ? existing : challenger;

	// More keys means more queries that must be union-ed
	if (
		challenger.mode_ === "query" &&
		existing.mode_ === "query" &&
		challenger.keys_.length !== existing.keys_.length
	)
		return challenger.keys_.length < existing.keys_.length
			? challenger
			: existing;

	const moreIdealIndex = compareIdealIndexesForValueComparison(
		refColumnLike,
		challenger.index_,
		existing.index_,
		sortingConditions,
	);

	return challenger.index_ === moreIdealIndex ? challenger : existing;
};

export const getIdealIndexForEqualityishCondition: GetIdealIndexForValueComparison<
	EqualityishCondition,
	IdealIndexForEqualityish
> = (condition, sortingConditions) => {
	if (canConditionNotUseIndexesDirectly(condition)) return;

	const { columnLike_: conditionColumnLike } = condition;
	const relevantIndexes = getRelevantIndexesForColumnLike(conditionColumnLike);

	let idealIndex: IdealIndexForEqualityish | undefined;

	for (const relevantIndex of relevantIndexes) {
		if (relevantIndex.type === MultiEntry) continue;

		const relevantIndexColumnLikes = relevantIndex.columnLikes;

		// the index is useless if another column-like besides the one for the condition is nullable
		if (
			isAnyOtherColumnLikeInIndexNullable(
				relevantIndexColumnLikes,
				conditionColumnLike,
			)
		)
			continue;

		const queryKeys = getQueryKeysForEqualityish(
			condition,
			relevantIndexColumnLikes,
		);

		const candidateIdealIndex: IdealIndexForEqualityish = queryKeys
			? { index_: relevantIndex, keys_: queryKeys, mode_: "query" }
			: { index_: relevantIndex, mode_: "scan" };

		idealIndex = compareIdealIndexesForEqualityish(
			conditionColumnLike,
			candidateIdealIndex,
			idealIndex,
			sortingConditions,
		);
	}

	return idealIndex;
};

interface _IdealIndexForRangeish extends IdealIndexBase<NonMultiEntryIdx> {
	mode_: "query";

	/** At least one range that must be queried on the given index.
	 *
	 * For more than a single range, union the results of the queried ranges.
	 */
	ranges_: AtLeastOne<StorageKeyRange>;
}
type IdealIndexForRangeish = _IdealIndexForRangeish | IdealIndexForScanOnly;

/** For composite keys where the relevant range condition isn't leftmost, so we need to use the domain for column-likes we find and pad em */
interface PositionalRangeCandidatePrefix {
	key: AdapterValidKey;
	type: "prefix";
}

/** The relevant range we're looking for */
interface PositionalRangeCandidateTerminal {
	gt?: { open: boolean; key: AdapterValidKey };
	lt?: { open: boolean; key: AdapterValidKey };
	type: "terminal";
}

/** For cases where the terminal range condition is exclusive (> or <) and so we need to pad the rest of the composite (if the terminal broke it early) for correctness */
interface PositionalRangeCandidateSuffix {
	gt?: MAX_QUERY_RANGE_KEY;
	lt?: MIN_QUERY_RANGE_KEY;
	type: "suffix";
}

type PositionalRangeCandidateMember =
	| PositionalRangeCandidateTerminal
	| PositionalRangeCandidatePrefix
	| PositionalRangeCandidateSuffix;

/**
 * This is effectively [...ReadonlyArray<Prefix>[], Terminal, ...(readonly [Suffix])[]], so prefixes come first (if any), then the GUARANTEED terminal, then suffixes last (if any), but atm (24-10-2026), typescript doesn't like more than 1 rest array in a type :p
 */
type PositionalRangeCandidates =
	| readonly [readonly [PositionalRangeCandidateTerminal]]
	| ReadonlyArray<
			| ReadonlyArray<PositionalRangeCandidatePrefix>
			| readonly [PositionalRangeCandidateTerminal]
			| readonly [PositionalRangeCandidateSuffix]
	  >;

const _getPositionalRangeCandidatePrefix = (
	condition: RangeishCondition,
): ReadonlyArray<PositionalRangeCandidatePrefix> =>
	getKeyDomainFromColumnLike(condition.columnLike_).map((member) => ({
		key: member,
		type: "prefix",
	}));

const _getPositionalRangeCandidateTerminal = (
	condition: RangeishCondition,
): [PositionalRangeCandidateTerminal] => {
	switch (condition.type) {
		case "gt":
		case "lt":
			return [
				{
					type: "terminal",
					[condition.type]: {
						key: condition.queryKey_,
						open: !condition.inclusive_,
					},
				},
			];
		case "range":
			return [
				{
					gt: {
						key: condition.min_.queryKey_,
						open: !condition.min_.inclusive_,
					},
					lt: {
						key: condition.max_.queryKey_,
						open: !condition.max_.inclusive_,
					},
					type: "terminal",
				},
			];
	}
};

/**
 * Only exclusive bounds (> or <) need explicit handling since they're more specific than their inclusive versions (>= or <=)
 */
const _getPositionalRangeCandidateSuffix = (
	condition: RangeishCondition,
): [PositionalRangeCandidateSuffix] => {
	const _undefined = undefined;

	switch (condition.type) {
		case "gt":
			return [
				{
					// For age > 5, on index [status, age, city], ["a", 5, "NYC"] > ["a", 5] but not ["a", 5, MAX_QUERY_RANGE_KEY] since the bound MUST sit above every row with the age of 5
					gt: condition.inclusive_ ? _undefined : MAX_QUERY_RANGE_KEY,
					type: "suffix",
				},
			];
		case "lt":
			return [
				{
					// Similar logic to `gt` but 'inversed'
					lt: condition.inclusive_ ? _undefined : MIN_QUERY_RANGE_KEY,
					type: "suffix",
				},
			];
		case "range":
			return [
				{
					gt: condition.min_.inclusive_ ? _undefined : MAX_QUERY_RANGE_KEY,
					lt: condition.max_.inclusive_ ? _undefined : MIN_QUERY_RANGE_KEY,
					type: "suffix",
				},
			];
	}
};

/**
 * NOTE: Assumes that the index column-likes will always contain the column-like of the given condition, and said index column-likes are not disqualified by nullability
 */
const _collectPositionalRangeCandidates = (
	condition: RangeishCondition,
	indexColumnLikes: AtLeastOne<ColumnLike>,
): PositionalRangeCandidates | undefined => {
	const candidates: [...PositionalRangeCandidates] = [];

	let hasSeenConditionColumnLike = false,
		enumeratedKeyCount = 1;

	for (const indexColumnLike of indexColumnLikes) {
		// Too many queries to make, so give up for a full scan strategy
		if (enumeratedKeyCount > MAX_ENUMERATED_COMPOSITE_KEYS) return;

		if (areColumnLikesEqual(condition.columnLike_, indexColumnLike)) {
			hasSeenConditionColumnLike = true;
			candidates.push(_getPositionalRangeCandidateTerminal(condition));
		} else {
			const candidate = hasSeenConditionColumnLike
				? _getPositionalRangeCandidateSuffix(condition)
				: _getPositionalRangeCandidatePrefix(condition);

			if (!candidate.length) return;

			candidates.push(candidate);
			enumeratedKeyCount *= candidate.length;
		}
	}

	return candidates;
};

const _initRangePartFromCandidateMember = (
	member: PositionalRangeCandidateMember,
): StorageKeyRange => {
	if (member.type === "prefix") {
		// Stuff it under `only` cus we'll move it off once we reach the 'terminal' candidate member
		return { only: [member.key] };
	} else if (member.type === "terminal") {
		const range: StorageKeyRange = {};

		// Wrap them in an array since we know the end result are composite keys
		if (member.gt) range.gt = { key: [member.gt.key], open: member.gt.open };
		if (member.lt) range.lt = { key: [member.lt.key], open: member.lt.open };

		return range;
	}
	// A suffix member can't be in the first candidate
	else
		throw createInternalError(
			`Invalid suffix positional range candidate found`,
		);
};

const _mergeCandidateMemberIntoRangePart = (
	rangePart: Readonly<StorageKeyRange>,
	candidateMember: PositionalRangeCandidateMember,
): StorageKeyRange => {
	if (candidateMember.type === "prefix") {
		// Append to the existing `only`
		return {
			only: assertArrayOfKeys(rangePart.only).concat(candidateMember.key),
		};
	} else if (candidateMember.type === "terminal") {
		const range: StorageKeyRange = {};

		// Copy over the key at `only` (if any) since those are the domains we need to prepend against the actual range that should be queried
		const keyPrefix = rangePart.only ? assertArrayOfKeys(rangePart.only) : [];

		// We can discard `only` afterwards
		if (candidateMember.gt)
			range.gt = {
				key: keyPrefix.concat(candidateMember.gt.key),
				open: candidateMember.gt.open,
			};
		if (candidateMember.lt)
			range.lt = {
				key: keyPrefix.concat(candidateMember.lt.key),
				open: candidateMember.lt.open,
			};

		return range;
	} else {
		const range: StorageKeyRange = {};

		// Append suffixes to the existing ranges IF they're open/exclusive
		if (rangePart.gt)
			range.gt = {
				...rangePart.gt,
				key:
					rangePart.gt.open && candidateMember.gt
						? assertArrayOfKeys(rangePart.gt.key).concat(candidateMember.gt)
						: rangePart.gt.key,
			};
		if (rangePart.lt)
			range.lt = {
				...rangePart.lt,
				key:
					rangePart.lt.open && candidateMember.lt
						? assertArrayOfKeys(rangePart.lt.key).concat(candidateMember.lt)
						: rangePart.lt.key,
			};
		return range;
	}
};

const _enumerateCompositesFromRangeCandidates = (
	candidates: PositionalRangeCandidates,
): ReadonlyArray<StorageKeyRange> => {
	const firstCandidate = candidates[0];

	if (firstCandidate && candidates.length === 1) {
		if (firstCandidate[0].type !== "terminal")
			throw createInternalError(
				`Unidentified candidate found of type '${firstCandidate[0].type}'`,
			);

		return [firstCandidate[0]];
	}

	return candidates.reduce<ReadonlyArray<StorageKeyRange>>(
		(compositeRanges, candidate) =>
			compositeRanges.length
				? compositeRanges.flatMap((rangePart) =>
						candidate.map((candidateMember) =>
							_mergeCandidateMemberIntoRangePart(rangePart, candidateMember),
						),
					)
				: candidate.map(_initRangePartFromCandidateMember),
		[],
	);
};

const getQueryKeysForRangeish = (
	condition: RangeishCondition,
	indexColumnLikes: AtLeastOne<ColumnLike>,
): AtLeastOne<StorageKeyRange> | undefined => {
	const candidates = _collectPositionalRangeCandidates(
		condition,
		indexColumnLikes,
	);

	if (!candidates) return;

	return assertAtLeastOne(_enumerateCompositesFromRangeCandidates(candidates));
};

const compareIdealIndexesForRangeish: CompareIdealIndexes<
	IdealIndexForRangeish
> = (refColumnLike, challenger, existing, sortingConditions) => {
	if (!challenger) return existing;
	if (!existing) return challenger;

	// Scans are the worst cases
	if (challenger.mode_ !== existing.mode_)
		return challenger.mode_ === "scan" ? existing : challenger;

	if (challenger.mode_ === "query" && existing.mode_ === "query") {
		// More ranges means more queries that must be union-ed
		if (challenger.ranges_.length !== existing.ranges_.length)
			return challenger.ranges_.length < existing.ranges_.length
				? challenger
				: existing;

		// This comment is mostly dead code rn.
		// // Prefer fully bounded ranges over partially bounded ones (might delete this if nearly useless)
		// const countRangeBounds = (range: StorageKeyRange) =>
		// 	(range.gt ? 1 : 0) + (range.lt ? 1 : 0);
		// const challengerSmallestBound = Math.min(
		// 	...challenger.ranges_.map(countRangeBounds),
		// );
		// const existingSmallestBound = Math.min(
		// 	...existing.ranges_.map(countRangeBounds),
		// );

		// if (challengerSmallestBound !== existingSmallestBound)
		// 	return challengerSmallestBound > existingSmallestBound
		// 		? challenger
		// 		: existing;
	}

	const moreIdealIndex = compareIdealIndexesForValueComparison(
		refColumnLike,
		challenger.index_,
		existing.index_,
		sortingConditions,
	);

	return challenger.index_ === moreIdealIndex ? challenger : existing;
};

export const getIdealIndexForRangeishCondition: GetIdealIndexForValueComparison<
	RangeishCondition,
	IdealIndexForRangeish
> = (condition, sortingConditions) => {
	const { columnLike_: conditionColumnLike } = condition;
	const relevantIndexes = getRelevantIndexesForColumnLike(conditionColumnLike);

	let idealIndex: IdealIndexForRangeish | undefined;

	for (const relevantIndex of relevantIndexes) {
		if (relevantIndex.type === MultiEntry) continue;

		const relevantIndexColumnLikes = relevantIndex.columnLikes;

		// the index is useless if another column-like besides the one for the condition is nullable
		if (
			isAnyOtherColumnLikeInIndexNullable(
				relevantIndexColumnLikes,
				conditionColumnLike,
			)
		)
			continue;

		const queryRanges = getQueryKeysForRangeish(
			condition,
			relevantIndexColumnLikes,
		);

		const candidateIdealIndex: IdealIndexForRangeish = queryRanges
			? { index_: relevantIndex, mode_: "query", ranges_: queryRanges }
			: { index_: relevantIndex, mode_: "scan" };

		idealIndex = compareIdealIndexesForRangeish(
			conditionColumnLike,
			candidateIdealIndex,
			idealIndex,
			sortingConditions,
		);
	}

	return idealIndex;
};

interface _IdealIndexForHasishCondition
	extends IdealIndexBase<MultiEntryIdxBuilderResult> {
	mode_: "query";

	/** At least one range that must be queried on the given index.
	 *
	 * For more than a single range, union the results of the queried ranges.
	 */
	ranges_: AtLeastOne<StorageKeyRange>;
}
type IdealIndexForHasishCondition = _IdealIndexForHasishCondition;

const compareIdealIndexesForHasish: CompareIdealIndexes<
	IdealIndexForHasishCondition
> = (_refColumnLike, challenger, existing, _sortingConditions) => {
	if (!challenger) return existing;
	if (!existing) return challenger;

	// Scans are the worst cases
	if (challenger.mode_ !== existing.mode_)
		return challenger.mode_ === "scan" ? existing : challenger;

	// More ranges means more queries that must be union-ed
	// This might be effectively dead code till I add `hasIn`/`hasOneOf`
	if (
		challenger.mode_ === "query" &&
		existing.mode_ === "query" &&
		challenger.ranges_.length !== existing.ranges_.length
	)
		return challenger.ranges_.length < existing.ranges_.length
			? challenger
			: existing;

	return existing;
};

const getQueryKeysForHasish = (
	condition: HasishCondition,
): AtLeastOne<StorageKeyRange> => {
	switch (condition.type) {
		case "has":
			return [{ only: condition.queryKey_ }];
		case "hasBetween":
			return [
				{
					gt: {
						key: condition.min_.queryKey_,
						open: !condition.min_.inclusive_,
					},
					lt: {
						key: condition.max_.queryKey_,
						open: !condition.max_.inclusive_,
					},
				},
			];
		case "hasGt":
		case "hasLt":
			return [
				{
					[condition.type === "hasGt" ? "gt" : "lt"]: {
						key: condition.queryKey_,
						open: !condition.inclusive_,
					},
				},
			];
	}
};

export const getIdealIndexForHasishCondition: GetIdealIndexForValueComparison<
	HasishCondition,
	IdealIndexForHasishCondition
> = (condition, sortingConditions) => {
	if (canConditionNotUseIndexesDirectly(condition)) return;

	const { columnLike_: conditionColumnLike } = condition;

	const relevantIndexes = getRelevantIndexesForColumnLike(conditionColumnLike);

	let idealIndex: IdealIndexForHasishCondition | undefined;

	const queryRanges = getQueryKeysForHasish(condition);

	for (const relevantIndex of relevantIndexes) {
		if (relevantIndex.type !== MultiEntry) continue;

		const candidateIdealIndex: IdealIndexForHasishCondition = {
			index_: relevantIndex,
			mode_: "query",
			ranges_: queryRanges,
		};

		idealIndex = compareIdealIndexesForHasish(
			conditionColumnLike,
			candidateIdealIndex,
			idealIndex,
			sortingConditions,
		);
	}

	return idealIndex;
};

const compareIdealIndexesForScanOnly: CompareIdealIndexes<
	IdealIndexForScanOnly
> = (refColumnLike, challenger, existing, sortingConditions) => {
	if (!challenger) return existing;
	if (!existing) return challenger;

	const moreIdealIndex = compareIdealIndexesForValueComparison(
		refColumnLike,
		challenger.index_,
		existing.index_,
		sortingConditions,
	);

	return challenger.index_ === moreIdealIndex ? challenger : existing;
};

export const getIdealIndexForScanOnlyCondition: GetIdealIndexForValueComparison<
	Exclude<
		ValueComparisonCondition,
		EqualityishCondition | RangeishCondition | HasishCondition
	>,
	IdealIndexForScanOnly
> = (condition, sortingConditions) => {
	if (canConditionNotUseIndexesDirectly(condition)) return;

	const { columnLike_: conditionColumnLike } = condition;
	const relevantIndexes = getRelevantIndexesForColumnLike(conditionColumnLike);

	let idealIndex: IdealIndexForScanOnly | undefined;

	for (const relevantIndex of relevantIndexes) {
		if (relevantIndex.type === MultiEntry) continue;

		idealIndex = compareIdealIndexesForScanOnly(
			conditionColumnLike,
			{ index_: relevantIndex, mode_: "scan" },
			idealIndex,
			sortingConditions,
		);
	}

	return idealIndex;
};

interface IdealIndexForAndCondition extends IdealIndexBase, ScanOnlyIndex {
	/** Other conditions that could not be put into the query */
	filter_: ReadonlyArray<QueryCondition>;

	/** Matched conditions in the same order as what the index expects, so it can be lowered to a query  */
	matched_: ReadonlyArray<ValueComparisonCondition>;
}

/** Equality-ish condition with a unique / primary key (since it results in at-most ~1 or few results) */
const isAndConditionIndexMostCardinal = (
	candidate: IdealIndexForAndCondition,
): boolean => {
	const { index_, matched_ } = candidate;

	return (
		isIndexConventionallyUnique(index_) &&
		// index (composite or not) is fully fulfilled by the matched conditions
		matched_.length === index_.columnLikes.length &&
		matched_.every(
			(condition) =>
				condition.type === "eq" ||
				(condition.type === "inArray" && !condition.negated),
		)
	);
};

const getBetterIndexForAndCondition = (
	challenger?: IdealIndexForAndCondition,
	existing?: IdealIndexForAndCondition,
	sortingConditions?: AtLeastOneOrderByCondition,
): IdealIndexForAndCondition | undefined => {
	if (!challenger || !existing) return challenger ?? existing;

	const doesChallengerAbsorbMoreConditions =
		challenger.matched_.length > existing.matched_.length;

	if (challenger.mustScan_ && existing.mustScan_)
		return doesChallengerAbsorbMoreConditions ? challenger : existing;
	// If our index requires a scan anyway, we can't get *any* worse
	if (challenger.mustScan_) return existing;
	if (existing.mustScan_) return challenger;

	// Ensure we always use the most cardinal index (~1 or few results when queried)
	const isChallengerMostCardinal = isAndConditionIndexMostCardinal(challenger);
	const isExistingMostCardinal = isAndConditionIndexMostCardinal(existing);
	if (isChallengerMostCardinal !== isExistingMostCardinal)
		return isChallengerMostCardinal ? challenger : existing;

	// At this point, we may be able to shave off the semi-expensive cost of sorting
	if (
		sortingConditions &&
		doesIndexSatisfySorting(sortingConditions, challenger.index_) &&
		!doesIndexSatisfySorting(sortingConditions, existing.index_)
	)
		return challenger;

	// Whatever composite key that absorbs the most amount of conditions (to reduce filtering work)
	if (doesChallengerAbsorbMoreConditions) return challenger;

	return existing;
};

const isIndexDisqualifiedByNullMatchingConditions = (
	indexColumnLikes: ReadonlyArray<ColumnLike>,
	subConditions: ReadonlyArray<QueryCondition>,
): boolean =>
	subConditions.some(
		(condition) =>
			canConditionMatchNullRows(condition) &&
			getColumnFromColumnLike(condition.columnLike_)["~cfg"].isNullable &&
			isColumnLikeInIndex(indexColumnLikes, condition.columnLike_),
	);

type CompositableCondition = EqualityishCondition | RangeishCondition;

/** Builds a chain of conditions that can be used to query composite indexes */
const buildCompositeConditionChain = (
	indexColumnLikes: ReadonlyArray<ColumnLike>,
	subConditions: ReadonlyArray<QueryCondition>,
): ReadonlyArray<CompositableCondition> | undefined => {
	// For each index, try to create the longest composite
	const compositeConditionChain: CompositableCondition[] = [];

	// To know when the loop broke and what other index column-likes to check for nullability
	let i = 0;

	for (; i < indexColumnLikes.length; i++) {
		// biome-ignore lint/style/noNonNullAssertion: <Bounded by loop>
		const indexColumnLike = indexColumnLikes[i]!;

		let chainableEqualityishCondition: EqualityishCondition | undefined;
		let terminalRangeishCondition: RangeishCondition | undefined;

		for (const condition of subConditions) {
			const conditionType = condition.type;

			// Positive equality-ish conditions can be chained and are our best case so we can break the loop early
			if (
				(conditionType === "eq" ||
					(conditionType === "inArray" && !condition.negated)) &&
				areColumnLikesEqual(condition.columnLike_, indexColumnLike)
			) {
				chainableEqualityishCondition = condition;
				break;
			}
			// Range-ish conditions can be used in composites BUT terminate the chain, hence they'll be only used as a last resort
			else if (
				(conditionType === "gt" ||
					conditionType === "lt" ||
					conditionType === "range") &&
				areColumnLikesEqual(condition.columnLike_, indexColumnLike)
			) {
				terminalRangeishCondition = condition;
			}
		}

		if (chainableEqualityishCondition)
			compositeConditionChain.push(chainableEqualityishCondition);
		else if (terminalRangeishCondition) {
			// Can't chain any more so quit the column-like iteration
			compositeConditionChain.push(terminalRangeishCondition);
			i++; // Incremented since we're the terminal condition
			break;
		}
		// Missing a condition to continue the chain so quit with what we already have
		else break;
	}

	const unboundColumnLikes = indexColumnLikes.slice(i);

	// Rows absent under an unbound nullable member can't match a condition that excludes null, so such members are exempt
	if (isAnyOtherColumnLikeInIndexNullable(unboundColumnLikes)) {
		const exemptedColumnLikes = new Set<ColumnLike>();

		for (const subCondition of subConditions) {
			if (
				!canConditionMatchNullRows(subCondition) &&
				subCondition.type !== "not" &&
				subCondition.type !== "and" &&
				subCondition.type !== "or"
			) {
				exemptedColumnLikes.add(subCondition.columnLike_);
			}
		}

		if (
			isAnyOtherColumnLikeInIndexNullable(
				unboundColumnLikes,
				...exemptedColumnLikes,
			)
		)
			return;
	}

	return compositeConditionChain;
};

type GetIdealIndexForSubCondition<
	TQueryCondition extends QueryCondition = QueryCondition,
> = (
	queryCondition: TQueryCondition,
	siblingConditions: Iterable<QueryCondition>,
	sortingConditions?: AtLeastOneOrderByCondition,
) => IdealIndexForAndCondition | undefined;

const getIdealIndexForCompositableSubCondition: GetIdealIndexForSubCondition<
	CompositableCondition
> = (compositableCondition, _siblingConditions, sortingConditions) => {
	// Negated inArray cannot use indexes
	if (compositableCondition.type === "inArray" && compositableCondition.negated)
		return;

	// Collect the iterable into a reusable array
	const siblingConditions = [..._siblingConditions];
	const allSubConditions = [
		compositableCondition,
		...siblingConditions,
	] as const;

	const columnLike = compositableCondition.columnLike_;
	const relevantIndexes = getRelevantIndexesForColumnLike(columnLike);

	let bestFoundIndex: IdealIndexForAndCondition | undefined;

	for (const index of relevantIndexes) {
		const { columnLikes: indexColumnLikes, type: indexType } = index;

		// useless for these conditions
		if (indexType === IdxBuilderTypeEnum.MultiEntry) continue;

		// Best case; we have a unique / primary non-composite key on an equality, so we can use that directly!
		if (
			indexColumnLikes.length === 1 &&
			isIndexConventionallyUnique(index) &&
			isColumnLikeLeftmostInIndex(indexColumnLikes, columnLike) &&
			!isAnyOtherColumnLikeInIndexNullable(indexColumnLikes, columnLike)
		)
			return {
				filter_: siblingConditions,
				index_: index,
				matched_: [compositableCondition],
			};

		const possibleCompositeConditionChain = buildCompositeConditionChain(
			indexColumnLikes,
			allSubConditions,
		);

		if (!possibleCompositeConditionChain) continue;

		const possibleAndConditionIndex: IdealIndexForAndCondition = {
			// Exclude matched conditions
			filter_: allSubConditions.filter((subCondition) =>
				possibleCompositeConditionChain.every(
					// We can use reference equality here since no new conditions are ever created during this
					(compositeCondition) => compositeCondition !== subCondition,
				),
			),
			index_: index,
			matched_: possibleCompositeConditionChain,
			// If the chain is empty, we can't directly query the index and must fallback to a scan
			mustScan_: !possibleCompositeConditionChain.length,
		};

		bestFoundIndex = getBetterIndexForAndCondition(
			possibleAndConditionIndex,
			bestFoundIndex,
			sortingConditions,
		);
	}

	return bestFoundIndex;
};

const getIdealIndexForSubCondition: GetIdealIndexForSubCondition = (
	queryCondition,
	siblingConditions,
	sortingConditions,
) => {
	switch (queryCondition.type) {
		case "eq":
		case "inArray":
		case "gt":
		case "lt":
		case "range":
			return getIdealIndexForCompositableSubCondition(
				queryCondition,
				siblingConditions,
				sortingConditions,
			);
		// None of these can do anything special with a composite
		case "like":
		case "isNull":
		case "custom":
		case "has":
		case "hasBetween":
		case "hasGt":
		case "hasLt": {
			const IdealIndex =
				getIdealIndexForValueComparisonCondition(queryCondition);

			if (IdealIndex) {
				const materializedSiblingConditions = [...siblingConditions];

				if (
					!isIndexDisqualifiedByNullMatchingConditions(
						IdealIndex.index_.columnLikes,
						materializedSiblingConditions,
					)
				)
					return {
						filter_: materializedSiblingConditions,
						index_: IdealIndex.index_,
						matched_: [queryCondition],
						mustScan_: IdealIndex.mustScan_,
					};
			}

			return;
		}
		case "and":
		case "or":
		case "not":
			return;
		default:
			throw DrizzlidbError.fromNever(queryCondition);
	}
};

function* getSiblingConditions(
	subConditions: Iterable<QueryCondition>,
	focusCondition: QueryCondition,
): Generator<QueryCondition> {
	for (const subCondition of subConditions) {
		if (subCondition.id !== focusCondition.id) yield subCondition;
	}
}

/**
 * Gets the best usable index for an `AND` condition. Said best index MUST return the smallest pool of values, since there may be residual conditions for in-memory filtering, and must have the least expensive filtering.
 *
 * Ranking is done in order:
 *
 * - Equality-ish condition with a unique / primary non-composite key (since it results in at-most 1 result for eq and likely a few for inArray) + residual condition filtering
 * - Whatever key (composite or not, but preferably composite) that absorbs the most amount of conditions (to reduce filtering work) + residual condition filtering
 *
 */
export const getIdealIndexForAndCondition = (
	{ conditions_: subConditions }: AndCondition,
	sortingConditions?: AtLeastOneOrderByCondition,
): IdealIndexForAndCondition | undefined => {
	let bestFoundIndex: IdealIndexForAndCondition | undefined;

	for (const [_, subCondition] of subConditions) {
		const newlyFoundIndex = getIdealIndexForSubCondition(
			subCondition,
			getSiblingConditions(subConditions.values(), subCondition),
			sortingConditions,
		);

		bestFoundIndex = getBetterIndexForAndCondition(
			newlyFoundIndex,
			bestFoundIndex,
			sortingConditions,
		);
	}

	return bestFoundIndex;
};
