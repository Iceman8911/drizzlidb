import { describe, expect, it } from "bun:test";
import { array, json, number, serial, string } from "@/column";
import { createTable } from "@/table";
import { IdxBuilderTypeEnum, type IdxName } from "@/table/index-builder";
import { findBestQueryableIndexForColumnLike } from "./index-optimization";

describe("findBestQueryableIndexForColumnLike", () => {
	describe("single-column primary key", () => {
		const Users = createTable(
			"Users",
			{ id: serial(), name: string() },
			({ id }, { pk }) => [pk().on(id)],
		);

		it("returns the PK (non-composite, no columnPositionInCompositeIndex_) when the column matches the PK head", () => {
			const result = findBestQueryableIndexForColumnLike(Users.c.id, Users);

			expect(result).not.toBeNull();
			expect(result?.index_).toBe(Users.pk);
			expect(result?.columnPositionInCompositeIndex_).toBeUndefined();
		});

		it("returns null for a column that is not part of any index", () => {
			const result = findBestQueryableIndexForColumnLike(Users.c.name, Users);

			expect(result).toBeNull();
		});
	});

	describe("single-column secondary key", () => {
		const Users = createTable(
			"Users",
			{ email: string(), id: serial(), name: string() },
			({ id, email, name }, { pk, unique }) => [
				pk().on(id),
				unique().on(email),
				unique().on(name),
			],
		);

		it("returns a non-composite secondary index when the column matches its head", () => {
			const result = findBestQueryableIndexForColumnLike(Users.c.email, Users);

			expect(result).not.toBeNull();
			expect(result?.index_.type).toBe(IdxBuilderTypeEnum.Uniq);
			expect(result?.index_).toBe(
				Users.skMap.get("Users_email_unique_idx" as IdxName),
			);
			expect(result?.columnPositionInCompositeIndex_).toBeUndefined();
		});

		it("returns the index for the second secondary key", () => {
			const result = findBestQueryableIndexForColumnLike(Users.c.name, Users);

			expect(result?.index_).toBe(
				Users.skMap.get("Users_name_unique_idx" as IdxName),
			);
		});
	});

	describe("composite primary key", () => {
		const Users = createTable(
			"Users",
			{ category: string(), id: number(), subcategory: string() },
			({ category, id, subcategory }, { pk }) => [
				pk().on(category, subcategory, id),
			],
		);

		it("returns the PK with columnPositionInCompositeIndex_ = 0 when matching the leftmost column", () => {
			const result = findBestQueryableIndexForColumnLike(
				Users.c.category,
				Users,
			);

			expect(result).not.toBeNull();
			expect(result?.index_).toBe(Users.pk);
			expect(result?.columnPositionInCompositeIndex_).toBe(0);
		});

		it("returns the PK with the correct position for a middle column", () => {
			const result = findBestQueryableIndexForColumnLike(
				Users.c.subcategory,
				Users,
			);

			expect(result?.index_).toBe(Users.pk);
			expect(result?.columnPositionInCompositeIndex_).toBe(1);
		});

		it("returns the PK with the correct position for the last column", () => {
			const result = findBestQueryableIndexForColumnLike(Users.c.id, Users);

			expect(result?.index_).toBe(Users.pk);
			expect(result?.columnPositionInCompositeIndex_).toBe(2);
		});

		it("returns null for a column not in the PK", () => {
			const Single = createTable(
				"Single",
				{ a: string(), b: string() },
				({ a }, { pk }) => [pk().on(a)],
			);

			expect(
				findBestQueryableIndexForColumnLike(Single.c.b, Single),
			).toBeNull();
		});
	});

	describe("preference ordering: non-composite > composite", () => {
		const Users = createTable(
			"Users",
			{ a: string(), b: string(), id: serial(), name: string() },
			({ a, b, id, name }, { pk, index }) => [
				pk().on(id),
				// `name` appears in two indexes: a non-composite (best) and a composite
				index().on(name),
				index().on(a, name, b),
			],
		);

		it("prefers the non-composite index over a composite one", () => {
			const result = findBestQueryableIndexForColumnLike(Users.c.name, Users);

			expect(result?.index_).toBe(Users.skMap.get("Users_name_idx" as IdxName));
			expect(result?.columnPositionInCompositeIndex_).toBeUndefined();
		});
	});

	describe("preference ordering: leftmost composite wins", () => {
		const Users = createTable(
			"Users",
			{ a: string(), b: string(), id: serial(), name: string() },
			({ a, b, id, name }, { pk, index }) => [
				pk().on(id),
				// name is at position 2 here
				index().on(a, b, name),
				// name is at position 1 here — better
				index().on(b, name),
			],
		);

		it("chooses the composite index where the column is closest to the head", () => {
			const result = findBestQueryableIndexForColumnLike(Users.c.name, Users);

			expect(result?.index_).toBe(
				Users.skMap.get("Users_b_name_idx" as IdxName),
			);
			expect(result?.columnPositionInCompositeIndex_).toBe(1);
		});
	});

	describe("preference ordering: non-composite PK head beats everything", () => {
		const Users = createTable(
			"Users",
			{ id: number(), name: string() },
			({ id, name }, { pk, index }) => [
				pk().on(id),
				// Even if the same column also appears in a secondary index, the PK head wins as long as it's non-composite
				index().on(name, id),
			],
		);

		it("returns the non-composite PK (id is head) even when a composite secondary covers id", () => {
			const result = findBestQueryableIndexForColumnLike(Users.c.id, Users);

			expect(result?.index_).toBe(Users.pk);
			expect(result?.columnPositionInCompositeIndex_).toBeUndefined();
		});
	});

	describe("composite PK head beats composite secondary", () => {
		const Users = createTable(
			"Users",
			{ a: string(), b: string(), id: number() },
			({ id, a, b }, { pk, index }) => [
				pk().on(a, id),
				// `a` is at position 0 in the composite PK; it is also covered by this secondary
				// but only at position 1. PK is checked first and returned immediately.
				index().on(b, a),
			],
		);

		it("returns the composite PK when its head matches, even before scanning secondary keys", () => {
			const result = findBestQueryableIndexForColumnLike(Users.c.a, Users);

			expect(result?.index_).toBe(Users.pk);
			expect(result?.columnPositionInCompositeIndex_).toBe(0);
		});
	});

	describe("keyPath column-likes", () => {
		type Meta = {
			foo: string;
			nested: { bar: number };
			/** Present in the type but not indexed */
			unindexed: string;
		};

		const Users = createTable(
			"Users",
			{ id: serial(), meta: json<Meta>().nullable() },
			({ id, meta }, { pk, index }) => [
				pk().on(id),
				index().on(meta.keyPath("foo")),
				index().on(meta.keyPath("nested.bar")),
			],
		);

		it("matches a non-composite keyPath secondary index", () => {
			const kp = Users.c.meta.keyPath("foo");
			const result = findBestQueryableIndexForColumnLike(kp, Users);

			expect(result?.index_).toBe(
				Users.skMap.get("Users_meta.foo_idx" as IdxName),
			);
			expect(result?.columnPositionInCompositeIndex_).toBeUndefined();
		});

		it("matches a nested keyPath secondary index", () => {
			const kp = Users.c.meta.keyPath("nested.bar");
			const result = findBestQueryableIndexForColumnLike(kp, Users);

			expect(result?.index_).toBe(
				Users.skMap.get("Users_meta.nested.bar_idx" as IdxName),
			);
		});

		it("returns null for a keyPath that is not indexed", () => {
			const kp = Users.c.meta.keyPath("unindexed");
			const result = findBestQueryableIndexForColumnLike(kp, Users);

			expect(result).toBeNull();
		});
	});

	describe("composite secondary key with three columns", () => {
		const Users = createTable(
			"Users",
			{ a: string(), b: string(), c: string(), id: serial() },
			({ id, a, b, c }, { pk, index }) => [pk().on(id), index().on(a, b, c)],
		);

		it("returns position 0 for the head of a composite secondary", () => {
			const result = findBestQueryableIndexForColumnLike(Users.c.a, Users);

			expect(result?.index_).toBe(
				Users.skMap.get("Users_a_b_c_idx" as IdxName),
			);
			expect(result?.columnPositionInCompositeIndex_).toBe(0);
		});

		it("returns position 1 for the middle column of a composite secondary", () => {
			const result = findBestQueryableIndexForColumnLike(Users.c.b, Users);

			expect(result?.columnPositionInCompositeIndex_).toBe(1);
		});

		it("returns position 2 for the last column of a composite secondary", () => {
			const result = findBestQueryableIndexForColumnLike(Users.c.c, Users);

			expect(result?.columnPositionInCompositeIndex_).toBe(2);
		});
	});

	describe("all index types as secondary keys", () => {
		const Users = createTable(
			"Users",
			{
				id: serial(),
				multi: array<string>(),
				regular: string(),
				uniq: string(),
			},
			({ id, regular, uniq, multi }, { pk, index, unique, multiEntry }) => [
				pk().on(id),
				index().on(regular),
				unique().on(uniq),
				multiEntry().on(multi),
			],
		);

		it("returns a regular index", () => {
			const result = findBestQueryableIndexForColumnLike(
				Users.c.regular,
				Users,
			);

			expect(result?.index_.type).toBe(IdxBuilderTypeEnum.Idx);
			expect(result?.index_).toBe(
				Users.skMap.get("Users_regular_idx" as IdxName),
			);
		});

		it("returns a unique index", () => {
			const result = findBestQueryableIndexForColumnLike(Users.c.uniq, Users);

			expect(result?.index_.type).toBe(IdxBuilderTypeEnum.Uniq);
			expect(result?.index_).toBe(
				Users.skMap.get("Users_uniq_unique_idx" as IdxName),
			);
		});

		it("returns a multi-entry index", () => {
			const result = findBestQueryableIndexForColumnLike(Users.c.multi, Users);

			expect(result?.index_.type).toBe(IdxBuilderTypeEnum.MultiEntry);
			expect(result?.index_).toBe(
				Users.skMap.get("Users_multi_multi_entry_idx" as IdxName),
			);
		});
	});
});
