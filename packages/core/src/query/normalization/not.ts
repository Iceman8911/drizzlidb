import { DrizzlidbError } from "@repo/error";
import {
	AndCondition,
	GreaterThanCondition,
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
	const { condition: conditionToNegate } = notCondition;

	switch (conditionToNegate.type) {
		case "not": {
			// Iteratively unwrap nested `not`s
			// `not(not(not(eq(foo, 1))))` -> `not(eq(foo, 1))``
			let innerCondition: QueryCondition = conditionToNegate;
			let negationCount = 0;

			while (innerCondition.type === "not") {
				negationCount++;
				innerCondition = innerCondition.condition;
			}

			const shouldNegate = negationCount % 2 === 0;

			return shouldNegate ? wrapThenNormalize(innerCondition) : innerCondition;
		}
		case "and": {
			// Push down De Morgan style
			// `not(and(A, B))` -> `or(not(A), not(B))`
			const normalized: QueryCondition[] = [];

			for (const condition of conditionToNegate.conditions.values()) {
				const cond = wrapThenNormalize(condition);
				if (cond) normalized.push(cond);
			}

			return normalizeOrCondition(new OrCondition(normalized));
		}
		case "or": {
			// Push down De Morgan style
			// `not(or(A, B))` -> `and(not(A), not(B))`
			const normalized: QueryCondition[] = [];

			for (const condition of conditionToNegate.conditions.values()) {
				const cond = wrapThenNormalize(condition);
				if (cond) normalized.push(cond);
			}

			return normalizeAndCondition(new AndCondition(normalized));
		}
		case "eq": {
			const { columnLike, value } = conditionToNegate;

			// `not(eq(foo, 1))` -> `or(gt(foo, 1), lt(foo, 1))`
			return new OrCondition([
				new GreaterThanCondition(columnLike, value, false),
				new LessThanCondition(columnLike, value, false),
			]);
		}
		case "gt":
			// `not(gt(foo, 1))` -> `lte(foo, 1)`
			// `not(gte(foo, 1))` -> `lt(foo, 1)`
			return new LessThanCondition(
				conditionToNegate.columnLike,
				conditionToNegate.value,
				!conditionToNegate.inclusive,
			);
		case "lt":
			// `not(lt(bar, "A"))` -> `gte(bar, "A")`.
			// `not(lte(bar, "A"))` -> `gt(bar, "A")`
			return new GreaterThanCondition(
				conditionToNegate.columnLike,
				conditionToNegate.value,
				!conditionToNegate.inclusive,
			);
		case "range": {
			// `and(gt(foo, 20), lte(foo, 50))` -> `or(lte(foo, 20), gt(foo, 50))`
			return wrapThenNormalize(conditionToNegate.asBoundedAnd);
		}
		// These cannot be expressed as condition complements to toggle a flag for use in filtering
		case "inArray":
			return new InArrayCondition(
				conditionToNegate.columnLike,
				conditionToNegate.value,
				!conditionToNegate.negated,
			);
		// These cannot be expressed as condition complements to toggle a flag for use in filtering
		case "like":
			return new LikeCondition(
				conditionToNegate.columnLike,
				conditionToNegate.regex,
				!conditionToNegate.negated,
			);
		// `not(isNull(foo))` toggled via the internal negated flag, mirroring `like` and `inArray`
		case "isNull":
			return new IsNullCondition(
				conditionToNegate.columnLike,
				!conditionToNegate.negated,
			);
		default:
			throw DrizzlidbError.fromNever(conditionToNegate);
	}
};
