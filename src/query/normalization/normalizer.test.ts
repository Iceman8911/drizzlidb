import { describe, expect, it } from "bun:test";
import { boolean, date, number, serial, string } from "../../column";
import { createTable } from "../../table";
import {
	InArrayCondition,
	IsNullCondition,
	type QueryCondition,
	QueryConditionMethods,
} from "../conditions/where";
import { normalizeQuery } from "./normalizer";

const UserTable = createTable(
	"users",
	{
		age: number(),
		createdAt: date(),
		email: string(),
		id: serial(),
		isActive: boolean(),
		name: string(),
	},
	({ email, id }, { unique, pk }) => [pk().on(id), unique().on(email)],
);

const { and, eq, gt, inArray, isNull, not, or } = QueryConditionMethods;

describe(normalizeQuery.name, () => {
	it("passes through a single eq condition unchanged (value condition)", () => {
		const q = eq(UserTable.columns.id, 1);
		const normalized = normalizeQuery(q);

		expect(normalized).toStrictEqual(q);
	});

	it("passes through a single isNull condition unchanged (validates isNull arm)", () => {
		const q = isNull(UserTable.columns.email);
		const normalized = normalizeQuery(q);

		expect(normalized).toStrictEqual(q);
		expect(normalized).toBeInstanceOf(IsNullCondition);
	});

	it("passes through a single gt condition unchanged", () => {
		const q = gt(UserTable.columns.age, 18);
		const normalized = normalizeQuery(q);

		expect(normalized).toStrictEqual(q);
	});

	it("normalizes or(eq, eq) into inArray via a single pass", () => {
		const q = or(eq(UserTable.columns.id, 1), eq(UserTable.columns.id, 2));
		const normalized = normalizeQuery(q, 1);

		expect(normalized).toBeInstanceOf(InArrayCondition);
		expect(normalized).toStrictEqual(inArray(UserTable.columns.id, [1, 2]));
	});

	it("fully unwraps not(not(eq)) to eq (double-negation collapses in-pass)", () => {
		const q = not(not(eq(UserTable.columns.id, 1)));
		const afterOnePass = normalizeQuery(q, 1);

		// normalizeNotCondition eagerly unwraps double negation within a single
		// pass, so the result is already the leaf eq.
		expect(afterOnePass).toStrictEqual(eq(UserTable.columns.id, 1));
	});

	it("is idempotent on already-normalized input across extra passes", () => {
		const q = eq(UserTable.columns.id, 1);
		const twoPasses = normalizeQuery(q, 2);
		const threePasses = normalizeQuery(q, 3);

		expect(threePasses).toStrictEqual(twoPasses);
		expect(threePasses).toStrictEqual(q);
	});

	it("normalizes a deeply nested and/or tree into a stable form", () => {
		const q = and(
			or(eq(UserTable.columns.id, 1), eq(UserTable.columns.id, 2)),
			gt(UserTable.columns.age, 0),
		);
		const normalized = normalizeQuery(q) as QueryCondition | undefined;

		// The tree should normalize to an and whose children are the collapsed
		// inArray (from the or) and the preserved gt, without throwing.
		expect(normalized).toBeDefined();
		expect(normalized?.type).toBe("and");
	});
});
