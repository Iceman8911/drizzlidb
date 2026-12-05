import { describe, expect, it } from "bun:test";
import { array, number, string } from "@/column";
import {
	type AtLeastOneOrderByCondition,
	QueryOrderMethods,
} from "@/query/conditions/order-by";
import {
	CustomCondition,
	IsNullCondition,
	LikeCondition,
	QueryConditionMethods,
} from "@/query/conditions/where";
import { createTable } from "@/table";
import { getIdealIndexForScanOnlyCondition } from "./scan-only-condition";

const { asc } = QueryOrderMethods;
const { custom } = QueryConditionMethods;

const T = createTable(
	"scan_t",
	{
		alias: string().nullable(),
		altAlias: string().nullable(),
		handle: string().nullable(),
		handleTag: string(),
		id: number(),
		name: string(),
		nickname: string().nullable(),
		tags: array<string>(),
	},
	(
		{ id, name, nickname, handle, handleTag, alias, altAlias, tags },
		{ idx, multiEntry, pk },
	) => [
		pk().on(id),
		idx("idxName").on(name),
		idx("idxNickname").on(nickname),
		idx("idxHandleTagA").on(handle, handleTag),
		idx("idxHandleTagB").on(handle, name),
		idx("idxAliasAlt").on(alias, altAlias),
		multiEntry("tagsIdx").on(tags),
	],
);

const idxNickname = T.skMap.get("idxNickname");
const idxName = T.skMap.get("idxName");
const idxHandleTagA = T.skMap.get("idxHandleTagA");

describe(getIdealIndexForScanOnlyCondition, () => {
	it("gets no ideal index for custom() on a nullable column, since it may match `null`", () => {
		expect(
			getIdealIndexForScanOnlyCondition(
				custom(T.c.nickname, (nickname) => !nickname),
			),
		).toBeUndefined();
	});

	it("gets an ideal index for custom() on a non-nullable column, since it can never match `null`", () => {
		expect(
			getIdealIndexForScanOnlyCondition(custom(T.c.name, () => true)),
		).toStrictEqual({ index_: idxName, mode_: "scan", sort_: "next" });
	});

	it("treats custom() identically regardless of polarity", () => {
		// Nullable column
		expect(
			getIdealIndexForScanOnlyCondition(
				new CustomCondition(T.c.nickname, () => true),
			),
		).toStrictEqual(
			getIdealIndexForScanOnlyCondition(
				new CustomCondition(T.c.nickname, () => true, true),
			),
		);

		// Non-nullable column
		expect(
			getIdealIndexForScanOnlyCondition(
				new CustomCondition(T.c.name, () => true),
			),
		).toStrictEqual(
			getIdealIndexForScanOnlyCondition(
				new CustomCondition(T.c.name, () => true, true),
			),
		);
	});

	it("treats isNull() identically regardless of polarities", () => {
		expect(
			getIdealIndexForScanOnlyCondition(
				new IsNullCondition(T.c.nickname, false),
			)?.index_,
		).toBe(idxNickname);
		expect(
			getIdealIndexForScanOnlyCondition(new IsNullCondition(T.c.nickname, true))
				?.index_,
		).toBe(idxNickname);
	});

	it("still sweeps isNull when another index member is nullable", () => {
		expect(
			getIdealIndexForScanOnlyCondition(new IsNullCondition(T.c.alias, false)),
		).toBeUndefined();
		expect(
			getIdealIndexForScanOnlyCondition(new IsNullCondition(T.c.alias, true)),
		).toBeUndefined();
	});

	it("never puts isNull on a multiEntry index", () => {
		expect(
			getIdealIndexForScanOnlyCondition(new IsNullCondition(T.c.tags, false)),
		).toBeUndefined();
	});

	it("serves regex like in both polarities", () => {
		expect(
			getIdealIndexForScanOnlyCondition(new LikeCondition(T.c.name, /x/))
				?.index_,
		).toBe(idxName);
		expect(
			getIdealIndexForScanOnlyCondition(new LikeCondition(T.c.name, /x/, true))
				?.index_,
		).toBe(idxName);
	});

	it("still sweeps like when another index member is nullable", () => {
		expect(
			getIdealIndexForScanOnlyCondition(new LikeCondition(T.c.alias, /x/)),
		).toBeUndefined();
	});

	it("prefers a sorting-satisfying candidate among equal-shape scan candidates", () => {
		const orderBy: AtLeastOneOrderByCondition = [
			asc(T.c.handle),
			asc(T.c.handleTag),
		];
		const result = getIdealIndexForScanOnlyCondition(
			new LikeCondition(T.c.handle, /x/),
			orderBy,
		);

		expect(result?.index_).toBe(idxHandleTagA);
		expect(result?.sort_).toBe("next");
	});
});
