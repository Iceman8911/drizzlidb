import type { OrderByCondition } from "@/query/conditions/order-by";
import type { QueryCondition } from "@/query/conditions/where";
import { createInvalidQueryError } from "@/shared/error";
import type { AtLeastOne } from "@/shared/types/util";
import { isNotUndefined } from "@/shared/util";
import {
	isNonNegativeInteger,
	type NonNegativeInteger,
} from "@/shared/validation";
import type { Table } from "@/table";
import { QueryBuilder, type QueryBuilderConfig } from "./base";

type AtLeastOneOrderByCondition = AtLeastOne<OrderByCondition>;

export interface OrderedQueryBuilderConfig extends QueryBuilderConfig {
	limit_?: NonNegativeInteger;
	offset_?: NonNegativeInteger;
	orderBy_?: AtLeastOneOrderByCondition;

	/** Unless this is true, attempting to target all rows unintentionally will throw  */
	shouldAffectAll?: true;

	where_?: QueryCondition;
}

export abstract class QueryBuilderWithOrdering<
	const TTable extends Table,
> extends QueryBuilder {
	protected override state_: OrderedQueryBuilderConfig = {};

	/**
	 * Sets the maximum number of rows to manipulate and / or return from the query.
	 * @param limit - The maximum number of rows to return. Must be a non-NaN, non-negative integer.
	 * @throws {DrizzlidbError} If limit is already set or if the value is not a valid number.
	 * @returns this instance
	 */
	limit(limit: number): this {
		if (isNotUndefined(this.state_.limit_))
			throw this.createDuplicateValueError_("limit");

		if (!isNonNegativeInteger(limit))
			throw createInvalidQueryError("Not a non negative integer");

		this.state_.limit_ = limit;

		return this;
	}

	/**
	 * Sets the number of rows to skip before manipulating and / or returning results from the query.
	 * @param offset - The number of rows to skip. Must be a non-NaN, non-negative integer.
	 * @throws {DrizzlidbError} If offset is already set or if the value is not a valid number.
	 * @returns this instance
	 */
	offset(offset: number): this {
		if (isNotUndefined(this.state_.limit_))
			throw this.createDuplicateValueError_("offset");

		if (!isNonNegativeInteger(offset))
			throw createInvalidQueryError("Not a non negative integer");

		this.state_.offset_ = offset;

		return this;
	}

	/**
	 * Sets the order in which rows should be manipulated and / or returned from the query.
	 * @param orderByConditions - One or more ordering conditions to apply to the query.
	 * @throws {DrizzlidbError} If orderBy is already set.
	 * @returns this instance
	 */
	orderBy(...orderByConditions: AtLeastOneOrderByCondition): this {
		if (this.state_.orderBy_) throw this.createDuplicateValueError_("orderBy");

		this.state_.orderBy_ = orderByConditions;

		return this;
	}

	/**
	 * Narrows the affected rows to those matching the given condition.
	 *
	 * Not calling this method matches all rows.
	 *
	 * @param condition the filtering condition
	 * @returns this instance
	 */
	where<TSelf extends QueryBuilderWithOrdering<TTable>>(
		this: TSelf,
		condition: QueryCondition,
	): TSelf {
		if (this.state_.where_) throw this.createDuplicateValueError_("where");

		this.state_.where_ = condition;

		return this;
	}
}
