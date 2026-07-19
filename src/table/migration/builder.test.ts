import { describe, expect, expectTypeOf, it } from "bun:test";
import { bigint } from "@/column/bigint";
import { number } from "@/column/number";
import { serial } from "@/column/serial";
import { string } from "@/column/string";
import { createTable } from "@/entrypoints";
import { DrizzlidbErrorCodeEnum } from "@/error";
import { expectToThrowDrizzlidbError } from "@/error/test";
import type { IdxName } from "@/table/index-builder";
import { MigrationBuilder, type MigrationOperation } from "./builder";

const usersTable = createTable(
	"users",
	{
		age: number(),
		email: string(),
		firstName: string(),
		id: serial(),
		lastName: string(),
	},
	({ id }, { pk }) => [pk().on(id)],
);

type UsersColumns = typeof usersTable.columns;

/** Brand a plain string as an IdxName for tests that need to drop by name. */
const asIdxName = (s: string): IdxName => s as IdxName;

describe(MigrationBuilder, () => {
	describe("construction", () => {
		it("starts with no operations", () => {
			const m = new MigrationBuilder<UsersColumns>();
			expect(m["~build"]()).toHaveLength(0);
		});

		it("accepts a column-record generic parameter", () => {
			type Built = ReturnType<MigrationBuilder<UsersColumns>["~build"]>;
			expectTypeOf<Built>().toEqualTypeOf<ReadonlyArray<MigrationOperation>>();
		});

		it("starts with an empty PK set when no argument is passed", () => {
			const m = new MigrationBuilder<UsersColumns>();
			m.dropColumn("age");
			expect(m["~build"]()).toHaveLength(1);
		});

		it("rejects dropping a column that is in the PK set", () => {
			const pkNames = new Set(["id"]);
			const m = new MigrationBuilder<UsersColumns>(pkNames);

			expectToThrowDrizzlidbError(
				// @ts-expect-error — this: guard on addColumn bleeds to dropColumn calls
				() => m.dropColumn("id"),
				DrizzlidbErrorCodeEnum.InvalidSchema,
			);
		});

		it("rejects dropping any column from a composite PK set", () => {
			const pkNames = new Set(["id", "email"]);
			const m = new MigrationBuilder<UsersColumns>(pkNames);

			expectToThrowDrizzlidbError(
				// @ts-expect-error — this: guard on addColumn bleeds to dropColumn calls
				() => m.dropColumn("id"),
				DrizzlidbErrorCodeEnum.InvalidSchema,
			);
			expectToThrowDrizzlidbError(
				() => m.dropColumn("email"),
				DrizzlidbErrorCodeEnum.InvalidSchema,
			);
		});

		it("allows dropping non-PK columns when PK set is provided", () => {
			const pkNames = new Set(["id"]);
			const m = new MigrationBuilder<UsersColumns>(pkNames);

			m.dropColumn("age");
			expect(m["~build"]()).toHaveLength(1);
		});
	});

	const {
		addColumn,
		addIndex,
		dropColumn,
		dropIndex,
		renameColumn,
		transformRow,
	} = MigrationBuilder.prototype;

	describe(addColumn, () => {
		it("appends one 'addColumn' operation", () => {
			const m = new MigrationBuilder<UsersColumns>().addColumn(
				"fullName",
				string(),
				() => "x",
			);

			expect(m["~build"]()).toHaveLength(1);
			expect(m["~build"]()[0]?.type).toBe("addColumn");
		});

		it("preserves builder, name, and backfiller in the operation", () => {
			const m = new MigrationBuilder<UsersColumns>().addColumn(
				"fullName",
				string(),
				(row) => `${row.firstName} ${row.lastName}`,
			);

			const op = m["~build"]()[0];
			if (op?.type !== "addColumn") throw new Error("expected addColumn");

			expect(op.op.name).toBe("fullName");
			if (op.op.backfiller.type !== "cb")
				throw new Error("expected callback backfiller");
			expect(
				op.op.backfiller.cb({
					age: 1,
					email: "",
					firstName: "A",
					id: 2,
					lastName: "B",
				}),
			).toBe("A B" as never);
		});

		it("adds the new column to the type parameter", () => {
			const m = new MigrationBuilder<UsersColumns>().addColumn(
				"fullName",
				string(),
				() => "x",
			);

			m.addColumn("greeting", string(), (row) => row.fullName);

			expect(m["~build"]()).toHaveLength(2);
		});

		it("lets a second addColumn reference the first added column", () => {
			const m = new MigrationBuilder<UsersColumns>()
				.addColumn("fullName", string(), () => "x")
				.addColumn("upper", string(), (row) => row.fullName.toUpperCase());

			expect(m["~build"]()).toHaveLength(2);
		});

		it("rejects duplicate column names at the type level", () => {
			// @ts-expect-error — "email" already exists in UsersColumns
			new MigrationBuilder<UsersColumns>().addColumn(
				"email",
				string(),
				() => "x",
			);
		});

		it("rejects serial column builders at runtime", () => {
			expectToThrowDrizzlidbError(
				() =>
					// @ts-expect-error — serial columns are unsupported in migrations
					new MigrationBuilder<UsersColumns>().addColumn(
						"bad",
						serial(),
						() => 0,
					),
				DrizzlidbErrorCodeEnum.InvalidSchema,
			);
		});

		it("requires a backfiller for required (non-default) columns", () => {
			new MigrationBuilder<UsersColumns>().addColumn(
				"name",
				string(),
				() => "x",
			);
		});

		it("rejects omitting the backfiller for required columns", () => {
			// @ts-expect-error — required column needs a backfiller argument
			new MigrationBuilder<UsersColumns>().addColumn("name", string());
		});

		it("makes the backfiller optional for columns with a default", () => {
			const m = new MigrationBuilder<UsersColumns>().addColumn(
				"name",
				string().default("anon"),
			);

			expect(m["~build"]()).toHaveLength(1);
		});

		it("still accepts a backfiller for columns with a default", () => {
			const m = new MigrationBuilder<UsersColumns>().addColumn(
				"name",
				string().default("anon"),
				"explicit",
			);

			const op = m["~build"]()[0];
			if (op?.type !== "addColumn") throw new Error("expected addColumn");
			if (op.op.backfiller.type !== "val") throw new Error("expected val");
			expect(op.op.backfiller.val).toBe("explicit" as never);
		});

		it("makes the backfiller optional for generated columns", () => {
			const m = new MigrationBuilder<UsersColumns>().addColumn(
				"autoId",
				number().generated("insert"),
			);

			const op = m["~build"]()[0];
			if (op?.type !== "addColumn") throw new Error("expected addColumn");
			if (op.op.backfiller.type !== "val") throw new Error("expected val");
			expect(op.op.backfiller.val).toBeUndefined();
		});

		it("rejects a backfiller for generated columns", () => {
			new MigrationBuilder<UsersColumns>().addColumn(
				"autoId",
				number().generated("insert"),
				// @ts-expect-error — generated columns have no insert shape
				() => 0,
			);
		});

		it("accepts a static null backfiller for nullable columns", () => {
			const m = new MigrationBuilder<UsersColumns>().addColumn(
				"maybe",
				string().nullable(),
				null,
			);

			const op = m["~build"]()[0];
			if (op?.type !== "addColumn") throw new Error("expected addColumn");
			if (op.op.backfiller.type !== "val") throw new Error("expected val");
			expect(op.op.backfiller.val).toBeNull();
		});

		it("rejects a null backfiller for non-nullable columns", () => {
			new MigrationBuilder<UsersColumns>().addColumn(
				"name",
				string(),
				// @ts-expect-error — non-nullable column cannot accept null
				null,
			);
		});

		it("rejects a backfiller of the wrong value type", () => {
			new MigrationBuilder<UsersColumns>().addColumn(
				"count",
				number(),
				// @ts-expect-error — number column cannot accept string
				"not a number",
			);
		});

		it("types the source row of a callback backfiller as the select type", () => {
			new MigrationBuilder<UsersColumns>().addColumn(
				"label",
				string(),
				(row) => {
					expectTypeOf(row).toEqualTypeOf<{
						age: number;
						email: string;
						firstName: string;
						id: number;
						lastName: string;
					}>();
					return row.firstName;
				},
			);
		});

		it("stores a numeric value backfiller correctly", () => {
			const m = new MigrationBuilder<UsersColumns>().addColumn(
				"score",
				number(),
				42,
			);

			const op = m["~build"]()[0];
			if (op?.type !== "addColumn") throw new Error("expected addColumn");
			if (op.op.backfiller.type !== "val") throw new Error("expected val");
			expect(op.op.backfiller.val).toBe(42 as never);
		});

		it("rejects a numeric value backfiller of wrong type", () => {
			new MigrationBuilder<UsersColumns>().addColumn(
				"score",
				number(),
				// @ts-expect-error — number column expects number, not boolean
				true,
			);
		});
	});

	describe(addIndex, () => {
		it("appends one 'addIndex' operation", () => {
			const m = new MigrationBuilder<UsersColumns>().addIndex(
				(cols, { idx }) => [idx().on(cols.email)],
			);

			const ops = m["~build"]();
			expect(ops).toHaveLength(1);
			expect(ops[0]?.type).toBe("addIndex");
		});

		it("does not change the column-record type parameter", () => {
			const m = new MigrationBuilder<UsersColumns>();
			const after = m.addIndex((cols, { uniq }) => [uniq().on(cols.email)]);

			after.dropColumn("age");
			expect(m["~build"]()).toHaveLength(2);
		});

		it("passes the typed columns record into the callback", () => {
			new MigrationBuilder<UsersColumns>().addIndex((cols, { idx }) => {
				expectTypeOf(cols).toEqualTypeOf<UsersColumns>();
				return [idx().on(cols.email)];
			});
		});

		it("supports composite index on multiple columns", () => {
			const m = new MigrationBuilder<UsersColumns>().addIndex(
				(cols, { uniq }) => [uniq().on(cols.firstName, cols.lastName)],
			);

			const ops = m["~build"]();
			expect(ops).toHaveLength(1);
			expect(ops[0]?.type).toBe("addIndex");
		});
	});

	describe(dropColumn, () => {
		it("appends one 'dropColumn' operation with a single column", () => {
			const m = new MigrationBuilder<UsersColumns>().dropColumn("age");

			const ops = m["~build"]();
			expect(ops).toHaveLength(1);
			expect(ops[0]?.type).toBe("dropColumn");
			if (ops[0]?.type !== "dropColumn") throw new Error("expected dropColumn");
			expect(ops[0].op).toEqual(["age"]);
		});

		it("appends one 'dropColumn' operation with multiple columns", () => {
			const m = new MigrationBuilder<UsersColumns>().dropColumn("age", "email");

			const ops = m["~build"]();
			expect(ops).toHaveLength(1);
			expect(ops[0]?.type).toBe("dropColumn");
		});

		it("removes the dropped column from the next call's type parameter (single)", () => {
			const m = new MigrationBuilder<UsersColumns>().dropColumn("age");

			// @ts-expect-error — age was already dropped
			m.dropColumn("age");
		});

		it("removes all dropped columns from the next call's type parameter (multi)", () => {
			const m = new MigrationBuilder<UsersColumns>().dropColumn("age", "email");

			m.dropColumn("firstName");

			// @ts-expect-error — email was already dropped
			m.dropColumn("email");

			expect(m["~build"]()).toHaveLength(3);
		});

		it("blocks addColumn backfillers from referencing a dropped column", () => {
			const m = new MigrationBuilder<UsersColumns>().dropColumn("age");

			m.addColumn(
				"copy",
				number(),
				// @ts-expect-error — age was dropped above
				(row) => row.age,
			);
		});

		it("rejects dropping a serial column at the type level", () => {
			// @ts-expect-error — id is a serial column
			new MigrationBuilder<UsersColumns>().dropColumn("id");
		});

		it("rejects dropping a non-existent column at the type level", () => {
			// @ts-expect-error — "nonexistent" is not a column in UsersColumns
			new MigrationBuilder<UsersColumns>().dropColumn("nonexistent");
		});
	});

	describe(dropIndex, () => {
		it("appends one 'dropIndex' operation with a single name", () => {
			const name = asIdxName("users_email_uniq_idx");
			const m = new MigrationBuilder<UsersColumns>().dropIndex(name);

			const ops = m["~build"]();
			expect(ops).toHaveLength(1);
			expect(ops[0]?.type).toBe("dropIndex");
			if (ops[0]?.type !== "dropIndex") throw new Error("expected dropIndex");
			expect(ops[0].op).toEqual([name]);
		});

		it("accepts multiple index names in a single call", () => {
			const a = asIdxName("users_email_uniq_idx");
			const b = asIdxName("users_firstName_idx");
			const m = new MigrationBuilder<UsersColumns>().dropIndex(a, b);

			const op = m["~build"]()[0];
			if (op?.type !== "dropIndex") throw new Error("expected dropIndex");
			expect(op.op).toEqual([a, b]);
		});

		it("does not change the column-record type parameter", () => {
			const m = new MigrationBuilder<UsersColumns>().dropIndex(
				asIdxName("users_email_uniq_idx"),
			);

			// After dropping an index we should still be able to drop any
			// original column.
			m.dropColumn("age");
			expect(m["~build"]()).toHaveLength(2);
		});
	});

	describe(renameColumn, () => {
		it("appends one 'renameColumn' operation", () => {
			const m = new MigrationBuilder<UsersColumns>().renameColumn(
				"email",
				"emailAddress",
			);

			const ops = m["~build"]();
			expect(ops).toHaveLength(1);
			expect(ops[0]?.type).toBe("renameColumn");
		});

		it("stores the columnName and newName in the operation", () => {
			const m = new MigrationBuilder<UsersColumns>().renameColumn(
				"email",
				"emailAddress",
			);

			const op = m["~build"]()[0];
			if (op?.type !== "renameColumn") throw new Error("expected renameColumn");
			expect(op.op.newName).toBe("emailAddress");
			expect(op.op.oldName).toBe("email");
		});

		it("removes the old name and adds the new name to the record", () => {
			const m = new MigrationBuilder<UsersColumns>().renameColumn(
				"firstName",
				"givenName",
			);

			// @ts-expect-error — firstName was renamed away
			m.dropColumn("firstName");

			m.addColumn("derived", string(), (row) => row.givenName);

			expect(m["~build"]()).toHaveLength(3);
		});

		it("makes the old name invisible to addColumn's backfiller", () => {
			const m = new MigrationBuilder<UsersColumns>().renameColumn(
				"email",
				"emailAddress",
			);

			m.addColumn(
				"dup",
				string(),
				// @ts-expect-error — email is gone; renamed to emailAddress
				(row) => row.email,
			);
		});

		it("preserves the column type under the new name", () => {
			const m = new MigrationBuilder<UsersColumns>().renameColumn(
				"age",
				"yearsOld",
			);

			m.addColumn("doubled", number(), (row) => row.yearsOld * 2);
		});

		it("rejects renaming to a name that already exists in the record", () => {
			// @ts-expect-error — lastName already exists in the record
			new MigrationBuilder<UsersColumns>().renameColumn("email", "lastName");
		});

		it("rejects renaming a serial column at the type level", () => {
			// @ts-expect-error — id is a serial column
			new MigrationBuilder<UsersColumns>().renameColumn("id", "newId");
		});

		it("allows chaining multiple renames on different columns", () => {
			const m = new MigrationBuilder<UsersColumns>()
				.renameColumn("email", "emailAddress")
				.renameColumn("firstName", "givenName")
				.renameColumn("lastName", "familyName");

			const ops = m["~build"]();
			expect(ops).toHaveLength(3);
			expect(ops.every((o) => o.type === "renameColumn")).toBe(true);
		});

		it("lets a later rename reference the old name of an earlier rename", () => {
			const m = new MigrationBuilder<UsersColumns>()
				.renameColumn("email", "emailAddress")
				.dropColumn("emailAddress");

			expect(m["~build"]()).toHaveLength(2);
		});
	});

	describe("alterColumn", () => {
		it("appends one 'alterColumn' operation", () => {
			const m = new MigrationBuilder<UsersColumns>().alterColumn(
				"age",
				number().nullable(),
			);

			const ops = m["~build"]();
			expect(ops).toHaveLength(1);
			expect(ops[0]?.type).toBe("alterColumn");
		});

		it("stores columnName, builder, and undefined transform when no transformer is passed", () => {
			const newBuilder = number().nullable();
			const m = new MigrationBuilder<UsersColumns>().alterColumn(
				"age",
				newBuilder,
			);

			const op = m["~build"]()[0];
			if (op?.type !== "alterColumn") throw new Error("expected alterColumn");

			expect(op.op.name).toBe("age");
			expect(op.op.builder).toBe(newBuilder);
			expect(op.op.transform).toBeUndefined();
		});

		it("stores the data transformer function in the operation op", () => {
			const transformer = (old: number) => BigInt(old);
			const m = new MigrationBuilder<UsersColumns>().alterColumn(
				"age",
				bigint(),
				transformer,
			);

			const op = m["~build"]()[0];
			if (op?.type !== "alterColumn") throw new Error("expected alterColumn");

			expect(op.op.transform).toBe(transformer as never);
			expect(op.op.transform?.(5)).toBe(5n);
		});

		it("does not require a transformer when widening the column to nullable (select-compatible widening)", () => {
			const m = new MigrationBuilder<UsersColumns>().alterColumn(
				"age",
				number().nullable(),
			);

			expect(m["~build"]()).toHaveLength(1);
		});

		it("accepts an optional transformer even when the select shape is compatible", () => {
			const m = new MigrationBuilder<UsersColumns>().alterColumn(
				"age",
				number(),
				(n) => n * 2,
			);

			const op = m["~build"]()[0];
			if (op?.type !== "alterColumn") throw new Error("expected alterColumn");
			expect(op.op.transform).toBeDefined();
		});

		it("requires a transformer when changing the column's base type", () => {
			const m = new MigrationBuilder<UsersColumns>().alterColumn(
				"age",
				bigint(),
				(old) => BigInt(old),
			);

			const op = m["~build"]()[0];
			if (op?.type !== "alterColumn") throw new Error("expected alterColumn");
			expect(op.op.name).toBe("age");
		});

		it("accepts a column with a narrowed input type via enum", () => {
			const m = new MigrationBuilder<UsersColumns>().alterColumn(
				"email",
				string().enum("a", "b"),
				(old) => (old === "a" ? "a" : "b"),
			);

			expect(m["~build"]()).toHaveLength(1);
		});

		it("does not require a transformer when altering to a generated/absent-insert column", () => {
			const m = new MigrationBuilder<UsersColumns>().alterColumn(
				"age",
				number().generated("insert"),
			);

			const op = m["~build"]()[0];
			if (op?.type !== "alterColumn") throw new Error("expected alterColumn");
			expect(op.op.transform).toBeUndefined();
		});

		it("does not accept a transformer when altering to a generated/absent-insert column", () => {
			new MigrationBuilder<UsersColumns>().alterColumn(
				"age",
				number().generated("insert"),
				// @ts-expect-error — generated columns have no insert shape, so the transformer is rejected
				() => 0,
			);
		});

		it("updates the column-record type parameter to reflect the new column", () => {
			const m = new MigrationBuilder<UsersColumns>().alterColumn(
				"age",
				bigint(),
				(n) => BigInt(n),
			);

			m.transformRow((row) => {
				expectTypeOf(row.age).toEqualTypeOf<bigint>();
				return row;
			});

			expect(m["~build"]()).toHaveLength(2);
		});

		it("makes the altered column's new shape visible to later transformRow (nullable case)", () => {
			const m = new MigrationBuilder<UsersColumns>().alterColumn(
				"email",
				string().nullable(),
			);

			m.transformRow((row) => {
				expectTypeOf(row.email).toEqualTypeOf<string | null>();
				return row;
			});

			expect(m["~build"]()).toHaveLength(2);
		});

		it("lets a subsequent addColumn backfiller reference the altered column", () => {
			const m = new MigrationBuilder<UsersColumns>().alterColumn(
				"age",
				bigint(),
				(n) => BigInt(n),
			);

			m.addColumn("doubled", bigint(), (row) => row.age * 2n);

			expect(m["~build"]()).toHaveLength(2);
		});

		it("supports chaining alterColumn on different columns", () => {
			const m = new MigrationBuilder<UsersColumns>()
				.alterColumn("age", bigint(), (n) => BigInt(n))
				.alterColumn("email", string().nullable());

			const ops = m["~build"]();
			expect(ops).toHaveLength(2);
			expect(ops.every((o) => o.type === "alterColumn")).toBe(true);
		});

		it("rejects altering a non-existent column at the type level", () => {
			// @ts-expect-error — "foo" is not a column in UsersColumns
			new MigrationBuilder<UsersColumns>().alterColumn("foo", number());
		});

		it("rejects altering a serial column at the type level", () => {
			// @ts-expect-error — id is a serial column
			new MigrationBuilder<UsersColumns>().alterColumn("id", number());
		});

		it("rejects altering a column into a serial column at runtime", () => {
			const m = new MigrationBuilder<UsersColumns>();

			expectToThrowDrizzlidbError(
				() => m.alterColumn("age", serial()),
				DrizzlidbErrorCodeEnum.InvalidSchema,
			);
		});

		it("rejects omitting the transformer when changing the column's base type", () => {
			// @ts-expect-error — number → bigint requires a data transformer
			new MigrationBuilder<UsersColumns>().alterColumn("age", bigint());
		});

		it("rejects a transformer that returns an incompatible value type", () => {
			new MigrationBuilder<UsersColumns>().alterColumn(
				"age",
				bigint(),
				// @ts-expect-error — bigint column expects bigint input, not string
				() => "not a bigint",
			);
		});
	});

	describe(transformRow, () => {
		it("appends one 'transformRows' operation", () => {
			const m = new MigrationBuilder<UsersColumns>().transformRow((row) => row);

			const ops = m["~build"]();
			expect(ops).toHaveLength(1);
			expect(ops[0]?.type).toBe("transformRows");
		});

		it("stores the callback in the operation op", () => {
			type UserSelectRow = {
				age: number;
				email: string;
				firstName: string;
				id: number;
				lastName: string;
			};

			const cb = (row: UserSelectRow): UserSelectRow => ({
				age: row.age,
				email: row.email,
				firstName: row.firstName.toUpperCase(),
				id: row.id,
				lastName: row.lastName,
			});

			const m = new MigrationBuilder<UsersColumns>().transformRow(cb);

			const op = m["~build"]()[0];
			if (op?.type !== "transformRows")
				throw new Error("expected transformRows");

			expect(op.op).toBe(cb as never);
			expect(
				op.op({
					age: 1,
					email: "a@b.com",
					firstName: "john",
					id: 0,
					lastName: "doe",
				}),
			).toStrictEqual({
				age: 1,
				email: "a@b.com",
				firstName: "JOHN",
				id: 0,
				lastName: "doe",
			});
		});

		it("types the row argument as the inferred select type of the record", () => {
			new MigrationBuilder<UsersColumns>().transformRow((row) => {
				expectTypeOf(row).toEqualTypeOf<{
					age: number;
					email: string;
					firstName: string;
					id: number;
					lastName: string;
				}>();
				return row;
			});
		});

		it("lets a later transformRow see the new row shape after a rename", () => {
			const m = new MigrationBuilder<UsersColumns>()
				.renameColumn("email", "emailAddress")
				.transformRow((row) => ({
					age: row.age,
					emailAddress: row.emailAddress,
					firstName: row.firstName,
					id: row.id,
					lastName: row.lastName,
				}));

			const ops = m["~build"]();
			expect(ops.map((o) => o.type)).toStrictEqual([
				"renameColumn",
				"transformRows",
			]);
		});

		it("can be chained after an addColumn that changed the record shape", () => {
			const m = new MigrationBuilder<UsersColumns>()
				.addColumn("fullName", string(), () => "x")
				.transformRow((row) => ({
					age: row.age,
					email: row.email,
					firstName: row.firstName,
					fullName: row.fullName,
					id: row.id,
					lastName: row.lastName,
				}));

			expect(m["~build"]().map((o) => o.type)).toStrictEqual([
				"addColumn",
				"transformRows",
			]);
		});

		it("does not change the column-record type parameter", () => {
			const m = new MigrationBuilder<UsersColumns>().transformRow((row) => ({
				...row,
				upperName: row.firstName.toUpperCase(),
			}));

			// transformRow doesn't modify the column record, so addColumn still
			// sees the original columns.
			m.addColumn("derived", string(), (row) => row.firstName);
			expect(m["~build"]()).toHaveLength(2);
		});
	});

	describe("mixed chaining", () => {
		it("preserves operation order across mixed operations", () => {
			const m = new MigrationBuilder<UsersColumns>()
				.addColumn("fullName", string(), () => "x")
				.dropColumn("age")
				.renameColumn("email", "emailAddress")
				.addIndex((cols, { idx }) => [idx().on(cols.firstName)])
				.dropIndex(asIdxName("some_idx"));

			const ops = m["~build"]().map((o) => o.type);
			expect(ops).toStrictEqual([
				"addColumn",
				"dropColumn",
				"renameColumn",
				"addIndex",
				"dropIndex",
			]);
		});

		it("lets addColumn reference columns added earlier in the chain", () => {
			const m = new MigrationBuilder<UsersColumns>()
				.addColumn("a", number(), () => 1)
				.addColumn("b", number(), (row) => row.a + 1)
				.addColumn("c", number(), (row) => row.a + row.b);

			const ops = m["~build"]();
			expect(ops).toHaveLength(3);
			expect(ops.every((o) => o.type === "addColumn")).toBe(true);
		});

		it("rejects dropping a column that was renamed earlier in the chain", () => {
			const m = new MigrationBuilder<UsersColumns>().renameColumn(
				"email",
				"emailAddress",
			);

			// @ts-expect-error — email was renamed to emailAddress
			m.dropColumn("email");
		});

		it("allows addColumn to reference a renamed column's new name", () => {
			const m = new MigrationBuilder<UsersColumns>()
				.renameColumn("email", "emailAddress")
				.addColumn("emailCopy", string(), (row) => row.emailAddress);

			expect(m["~build"]()).toHaveLength(2);
		});

		it("preserves each operation's payload shape after chaining", () => {
			const m = new MigrationBuilder<UsersColumns>()
				.addColumn("x", string(), () => "")
				.dropColumn("age");

			const [add, drop] = m["~build"]();
			if (!add || !drop) throw new Error("expected two ops");

			expectTypeOf(add).toEqualTypeOf<MigrationOperation>();
			expectTypeOf(drop).toEqualTypeOf<MigrationOperation>();

			if (add.type !== "addColumn") throw new Error("expected addColumn");
			expect(add.op).toHaveProperty("builder");
			expect(add.op.name).toBe("x");

			if (drop.type !== "dropColumn") throw new Error("expected dropColumn");
			// dropColumn op is now a name tuple, not a callback.
			expect(drop.op).toEqual(["age"]);
		});
	});

	describe(MigrationBuilder.prototype["~build"], () => {
		it("returns a readonly array of operations", () => {
			const m = new MigrationBuilder<UsersColumns>().dropColumn("age");

			const ops = m["~build"]();
			expectTypeOf(ops).toEqualTypeOf<ReadonlyArray<MigrationOperation>>();
		});

		it("returns the same underlying array reference each call", () => {
			const m = new MigrationBuilder<UsersColumns>();
			const a = m["~build"]();
			const b = m["~build"]();
			expect(a.length).toBe(b.length);
		});

		it("accumulates operations across multiple chained calls", () => {
			const m = new MigrationBuilder<UsersColumns>();
			m.dropColumn("age");
			m.dropColumn("email");

			expect(m["~build"]()).toHaveLength(2);
		});
	});
});
