import { DrizzlidbError } from "@/error";
import {
	AndCondition,
	CustomCondition,
	GreaterThanCondition,
	HasBetweenCondition,
	HasCondition,
	HasGreaterThanCondition,
	HasLessThanCondition,
	InArrayCondition,
	IsNullCondition,
	LessThanCondition,
	LikeCondition,
	NotCondition,
	OrCondition,
	type QueryCondition,
} from "../conditions/where";
import { normalizeAndCondition } from "./and";
import { normalizeOrCondition } from "./or";

const wrapThenNormalize = (condition: QueryCondition) =>
	normalizeNotCondition(new NotCondition(condition));

export const normalizeNotCondition = (
	notCondition: NotCondition,
): QueryCondition | undefined => {
	const { condition_: conditionToNegate } = notCondition;

	switch (conditionToNegate.type) {
		case "not": {
			// Iteratively unwrap nested `not`s
			// `not(not(not(eq(foo, 1))))` -> `not(eq(foo, 1))``
			let innerCondition: QueryCondition = conditionToNegate;
			let negationCount = 0;

			while (innerCondition.type === "not") {
				negationCount++;
				innerCondition = innerCondition.condition_;
			}

			const shouldNegate = negationCount % 2 === 0;

			return shouldNegate ? wrapThenNormalize(innerCondition) : innerCondition;
		}
		case "and": {
			// Push down De Morgan style
			// `not(and(A, B))` -> `or(not(A), not(B))`
			const normalized: QueryCondition[] = [];

			for (const condition of conditionToNegate.conditions_.values()) {
				const cond = wrapThenNormalize(condition);
				if (cond) normalized.push(cond);
			}

			return normalizeOrCondition(new OrCondition(normalized));
		}
		case "or": {
			// Push down De Morgan style
			// `not(or(A, B))` -> `and(not(A), not(B))`
			const normalized: QueryCondition[] = [];

			for (const condition of conditionToNegate.conditions_.values()) {
				const cond = wrapThenNormalize(condition);
				if (cond) normalized.push(cond);
			}

			return normalizeAndCondition(new AndCondition(normalized));
		}
		case "eq": {
			const { columnLike_, value_ } = conditionToNegate;

			// `not(eq(foo, 1))` -> `or(gt(foo, 1), lt(foo, 1))`
			return new OrCondition([
				new GreaterThanCondition(columnLike_, value_, false),
				new LessThanCondition(columnLike_, value_, false),
			]);
		}
		case "gt":
			// `not(gt(foo, 1))` -> `lte(foo, 1)`
			// `not(gte(foo, 1))` -> `lt(foo, 1)`
			return new LessThanCondition(
				conditionToNegate.columnLike_,
				conditionToNegate.value_,
				!conditionToNegate.inclusive_,
			);
		case "lt":
			// `not(lt(bar, "A"))` -> `gte(bar, "A")`.
			// `not(lte(bar, "A"))` -> `gt(bar, "A")`
			return new GreaterThanCondition(
				conditionToNegate.columnLike_,
				conditionToNegate.value_,
				!conditionToNegate.inclusive_,
			);
		case "range": {
			// `and(gt(foo, 20), lte(foo, 50))` -> `or(lte(foo, 20), gt(foo, 50))`
			return wrapThenNormalize(conditionToNegate.asBoundedAnd);
		}
		// These cannot be expressed as condition complements to toggle a flag for use in filtering
		case "inArray":
			return new InArrayCondition(
				conditionToNegate.columnLike_,
				conditionToNegate.value_,
				!conditionToNegate.negated,
			);
		// These cannot be expressed with complement toggling for use in filtering
		case "like":
			return new LikeCondition(
				conditionToNegate.columnLike_,
				conditionToNegate.regex_,
				!conditionToNegate.negated,
			);
		// `not(isNull(foo))` toggled via the internal negated flag, mirroring `like` and `inArray`
		case "isNull":
			return new IsNullCondition(
				conditionToNegate.columnLike_,
				!conditionToNegate.negated,
			);
		case "custom":
			return new CustomCondition(
				conditionToNegate.columnLike_,
				conditionToNegate.callback_,
				!conditionToNegate.negated,
			);

		// `not(has(foo, 1))` toggled via the internal negated flag, mirroring `like` and `inArray`.
		// The complement cannot be expressed as a condition since there is no "for all elements" form
		case "has":
			return new HasCondition(
				conditionToNegate.columnLike_,
				conditionToNegate.value_,
				!conditionToNegate.negated,
			);
		case "hasGt":
			return new HasGreaterThanCondition(
				conditionToNegate.columnLike_,
				conditionToNegate.value_,
				conditionToNegate.inclusive_,
				!conditionToNegate.negated,
			);
		case "hasLt":
			return new HasLessThanCondition(
				conditionToNegate.columnLike_,
				conditionToNegate.value_,
				conditionToNegate.inclusive_,
				!conditionToNegate.negated,
			);
		// Boundary conditions must be rebuilt since the (plain) `asBoundedAnd` form only exists on `RangeCondition` and
		// desugaring this into plain ranges would change semantics from "some element" to "the whole array".
		// Boundary inclusivity is range shape (unchanged); the negation flag lives on the whole condition
		case "hasBetween":
			return new HasBetweenCondition(
				new HasGreaterThanCondition(
					conditionToNegate.columnLike_,
					conditionToNegate.min_.value_,
					conditionToNegate.min_.inclusive_,
				),
				new HasLessThanCondition(
					conditionToNegate.columnLike_,
					conditionToNegate.max_.value_,
					conditionToNegate.max_.inclusive_,
				),
				!conditionToNegate.negated,
			);
		default:
			throw DrizzlidbError.fromNever(conditionToNegate);
	}
};
