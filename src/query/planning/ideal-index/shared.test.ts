import { describe, expect, it } from "bun:test";
import { string } from "@/column";
import { DrizzlidbError } from "@/error";
import {
	type AtLeastOneOrderByCondition,
	QueryOrderMethods,
} from "@/query/conditions/order-by";
import { NotCondition, QueryConditionMethods } from "@/query/conditions/where";
import { createTable } from "@/table";
import { getSortingCriteriaFromIndex } from "../sorting";
import {
	canConditionMatchNull,
	compareIdealIndexesForValueComparison,
	type IdealIndexBase,
} from "./shared";

const { eq, gt, isNull, custom, and, or } = QueryConditionMethods;
const { asc } = QueryOrderMethods;

const T = createTable(
	"t",
	{
		city: string(),
		email: string(),
		name: string(),
		nickname: string().nullable(),
	},
	({ name, email, city }, { idx, pk, uniq }) => [
		pk().on(name),
		idx("idxEmail").on(email),
		idx("idxNameCity").on(name, city),
		idx("idxCityEmail").on(city, email),
		uniq("uniqNameEmail").on(name, email),
	],
);

const idxEmail = T.skMap.get("idxEmail");
const uniqNameEmail = T.skMap.get("uniqNameEmail");
const idxNameCity = T.skMap.get("idxNameCity");
const idxCityEmail = T.skMap.get("idxCityEmail");

const { name, email, nickname, city } = T.c;

describe("canConditionMatchNull", () => {
	it("excludes null for eq", () => {
		expect(canConditionMatchNull(eq(name, "a"))).toBe(false);
	});

	it("matches null for isNull on a nullable column", () => {
		expect(canConditionMatchNull(isNull(nickname))).toBe(true);
	});

	it("matches null for custom on a nullable column", () => {
		expect(canConditionMatchNull(custom(nickname, () => true))).toBe(true);
	});

	it("and excludes null when one sub on the ref column excludes null", () => {
		const cond = and(eq(nickname, "a"), gt(nickname, "b"));
		expect(canConditionMatchNull(cond, nickname)).toBe(false);
	});

	it("and matches null when every sub on the ref column matches null", () => {
		const cond = and(
			isNull(nickname),
			custom(nickname, () => true),
		);
		expect(canConditionMatchNull(cond, nickname)).toBe(true);
	});

	it("and matches null through a nested or that matches null", () => {
		const cond = and(or(isNull(nickname)));
		expect(canConditionMatchNull(cond, nickname)).toBe(true);
	});

	it("or matches null when a sibling targets a different column", () => {
		const cond = or(eq(name, "a"));
		expect(canConditionMatchNull(cond, nickname)).toBe(true);
	});

	it("or matches null when a descendant matches null", () => {
		const cond = or(isNull(nickname), eq(nickname, "a"));
		expect(canConditionMatchNull(cond, nickname)).toBe(true);
	});

	it("or excludes null when every sub on the ref column excludes null", () => {
		const cond = or(eq(nickname, "a"), gt(nickname, "b"));
		expect(canConditionMatchNull(cond, nickname)).toBe(false);
	});

	it("rejects not outright", () => {
		expect(() =>
			canConditionMatchNull(new NotCondition(eq(nickname, "a")), nickname),
		).toThrow(DrizzlidbError);
	});

	it("excludes null for a non-nullable ref column regardless of its subs", () => {
		const cond = and(isNull(nickname));
		expect(canConditionMatchNull(cond, name)).toBe(false);
	});
});

describe(compareIdealIndexesForValueComparison, () => {
	const baseSort = "next";

	it("prefers non-composite over leftmost composite", () => {
		const challenger: IdealIndexBase = { index_: idxEmail, sort_: baseSort };
		const existing: IdealIndexBase = { index_: uniqNameEmail, sort_: baseSort };
		const result = compareIdealIndexesForValueComparison(
			email,
			challenger,
			existing,
		);
		expect(result).toBe(challenger);
	});

	it("prefers leftmost composite over mid-position composite", () => {
		const challenger: IdealIndexBase = {
			index_: idxCityEmail,
			sort_: baseSort,
		};
		const existing: IdealIndexBase = { index_: idxNameCity, sort_: baseSort };
		const result = compareIdealIndexesForValueComparison(
			city,
			challenger,
			existing,
		);
		expect(result).toBe(challenger);
	});

	it("throws when the ref column is not in an index", () => {
		// single-column indexes short-circuit before the membership check, so the throw needs a composite
		const challenger: IdealIndexBase = {
			index_: uniqNameEmail,
			sort_: baseSort,
		};
		const existing: IdealIndexBase = { index_: uniqNameEmail, sort_: baseSort };
		expect(() =>
			compareIdealIndexesForValueComparison(nickname, challenger, existing),
		).toThrow();
	});

	it("prefers PK/unique over regular via the uniqueness tiebreak", () => {
		const T5 = createTable("t5", { id: string() }, ({ id }, { pk, idx }) => [
			pk().on(id),
			idx("idIdx").on(id),
		]);
		const pkId = T5.pk;
		const idIdx = T5.skMap.get("idIdx");
		const challenger: IdealIndexBase = { index_: pkId, sort_: baseSort };
		const existing: IdealIndexBase = { index_: idIdx, sort_: baseSort };
		const result = compareIdealIndexesForValueComparison(
			T5.columns.id,
			challenger,
			existing,
		);
		expect(result).toBe(challenger);
	});

	it("returns existing on a full tie", () => {
		const challenger: IdealIndexBase = { index_: idxEmail, sort_: baseSort };
		const existing: IdealIndexBase = { index_: idxEmail, sort_: baseSort };
		const result = compareIdealIndexesForValueComparison(
			email,
			challenger,
			existing,
		);
		expect(result).toBe(existing);
	});

	it("ignores sorting when no orderBy was requested", () => {
		const orderBy: AtLeastOneOrderByCondition = [asc(email), asc(name)];
		const challenger: IdealIndexBase = {
			index_: uniqNameEmail,
			sort_: baseSort,
		};
		const existing: IdealIndexBase = { index_: idxEmail, sort_: orderBy };
		const result = compareIdealIndexesForValueComparison(
			email,
			challenger,
			existing,
		);
		expect(result).toBe(existing);
	});

	it("prefers a sorting-satisfying composite over non-composite when sorting is requested", () => {
		const orderBy: AtLeastOneOrderByCondition = [asc(email), asc(name)];
		const challenger: IdealIndexBase = {
			index_: uniqNameEmail,
			sort_: baseSort,
		};
		const existing: IdealIndexBase = { index_: idxEmail, sort_: orderBy };
		const result = compareIdealIndexesForValueComparison(
			email,
			challenger,
			existing,
			orderBy,
		);
		expect(result).toBe(challenger);
	});

	it("keeps requested sorting in-memory for a multi-range union, since its concatenated segments aren't globally index-ordered", () => {
		const orderBy: AtLeastOneOrderByCondition = [asc(email)];

		// without the union gate, `[asc(email)]` on idxEmail would delegate to "next"
		expect(getSortingCriteriaFromIndex(orderBy, idxEmail, 2)).toEqual(orderBy);
	});

	it("delegates requested sorting for single-range and scanning candidates", () => {
		const orderBy: AtLeastOneOrderByCondition = [asc(email)];

		expect(getSortingCriteriaFromIndex(orderBy, idxEmail, 1)).toBe("next");
		expect(getSortingCriteriaFromIndex(orderBy, idxEmail, 0)).toBe("next");
	});

	it("keeps the default direction when no sorting is requested, even for a multi-range union", () => {
		expect(getSortingCriteriaFromIndex(undefined, idxEmail, 2)).toBe("next");
	});
});
