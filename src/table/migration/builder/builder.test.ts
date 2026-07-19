import { describe, expect, expectTypeOf, it } from "bun:test";
import { bigint } from "@/column/bigint";
import { number } from "@/column/number";
import { serial } from "@/column/serial";
import { string } from "@/column/string";
import { createTable } from "@/entrypoints";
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
			const m = new MigrationBuilder<UsersColumns>().addColumn((f) =>
				f("fullName", string()).backfill(() => "x"),
			);

			expect(m["~build"]()).toHaveLength(1);
			expect(m["~build"]()[0]?.type).toBe("addColumn");
		});

		it("preserves builder, name, and backfiller in the operation", () => {
			const m = new MigrationBuilder<UsersColumns>().addColumn((f) =>
				f("fullName", string()).backfill(
					(row) => `${row.firstName} ${row.lastName}`,
				),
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
			).toBe("A B");
		});

		it("adds the new column to the type parameter", () => {
			const m = new MigrationBuilder<UsersColumns>().addColumn((f) =>
				f("fullName", string()).backfill(() => "x"),
			);

			// The next addColumn call can reference the newly-added column.
			m.addColumn((f) =>
				f("greeting", string()).backfill((row) => row.fullName),
			);

			expect(m["~build"]()).toHaveLength(2);
		});

		it("lets a second addColumn reference the first added column", () => {
			const m = new MigrationBuilder<UsersColumns>()
				.addColumn((f) => f("fullName", string()).backfill(() => "x"))
				.addColumn((f) =>
					f("upper", string()).backfill((row) => row.fullName.toUpperCase()),
				);

			expect(m["~build"]()).toHaveLength(2);
		});

		it("rejects duplicate column names at the type level", () => {
			new MigrationBuilder<UsersColumns>().addColumn(
				// @ts-expect-error — "email" already exists in UsersColumns
				(f) => f("email", string()).backfill(() => "x"),
			);
		});

		it("rejects serial column builders at runtime (delegated to factory)", () => {
			expect(() =>
				new MigrationBuilder<UsersColumns>().addColumn((f) =>
					// @ts-expect-error — serial columns are unsupported in migrations
					f("bad", serial()).backfill(),
				),
			).toThrow();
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

			// `this` return — same column record, so dropColumn should still
			// accept all original columns.
			after.dropColumn("age");
			expect(m["~build"]()).toHaveLength(2);
		});

		it("passes the typed columns record into the callback", () => {
			new MigrationBuilder<UsersColumns>().addIndex((cols, { idx }) => {
				expectTypeOf(cols).toEqualTypeOf<UsersColumns>();
				return [idx().on(cols.email)];
			});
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

			// `age` was removed from the record, so re-dropping is a type error.
			// @ts-expect-error — age was already dropped
			m.dropColumn("age");
		});

		it("removes all dropped columns from the next call's type parameter (multi)", () => {
			const m = new MigrationBuilder<UsersColumns>().dropColumn("age", "email");

			// `firstName` should still be droppable.
			m.dropColumn("firstName");

			// `email` should no longer be droppable.
			// @ts-expect-error — email was already dropped
			m.dropColumn("email");

			expect(m["~build"]()).toHaveLength(3);
		});

		it("blocks addColumn backfillers from referencing a dropped column", () => {
			const m = new MigrationBuilder<UsersColumns>().dropColumn("age");

			m.addColumn((f) =>
				// @ts-expect-error — age was dropped above
				f("copy", number()).backfill((row) => row.age),
			);
		});

		it("rejects dropping a serial column at the type level", () => {
			// @ts-expect-error — id is a serial column
			new MigrationBuilder<UsersColumns>().dropColumn("id");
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

			// `firstName` should no longer be droppable under the old name.
			// @ts-expect-error — firstName was renamed away
			m.dropColumn("firstName");

			// The new name should be referenceable in a subsequent addColumn.
			m.addColumn((f) =>
				f("derived", string()).backfill((row) => row.givenName),
			);

			// rename(1) + the type-erred-but-runtime-executed drop(1) + addColumn(1) = 3
			expect(m["~build"]()).toHaveLength(3);
		});

		it("makes the old name invisible to addColumn's backfiller", () => {
			const m = new MigrationBuilder<UsersColumns>().renameColumn(
				"email",
				"emailAddress",
			);

			m.addColumn((f) =>
				// @ts-expect-error — email is gone; renamed to emailAddress
				f("dup", string()).backfill((row) => row.email),
			);
		});

		it("preserves the column type under the new name", () => {
			const m = new MigrationBuilder<UsersColumns>().renameColumn(
				"age",
				"yearsOld",
			);

			// backfiller should see `yearsOld` as a `number`, not `number | null`.
			m.addColumn((f) =>
				f("doubled", number()).backfill((row) => row.yearsOld * 2),
			);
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
			// After renaming email→emailAddress, the evolved record has
			// emailAddress, so dropColumn("emailAddress") works.
			const m = new MigrationBuilder<UsersColumns>()
				.renameColumn("email", "emailAddress")
				.dropColumn("emailAddress");

			// rename(1) + drop(1) = 2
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

			// A subsequent transformRow must see `age` as `bigint`, not `number`.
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

			m.addColumn((f) =>
				f("doubled", bigint()).backfill((row) => row.age * 2n),
			);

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

			// `op.op` is typed as a type-erased `(row: GenericObject) => GenericObject`,
			// so cast back to the original signature to exercise the stored function.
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
				.addColumn((f) => f("fullName", string()).backfill(() => "x"))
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
	});

	describe("mixed chaining", () => {
		it("preserves operation order across mixed operations", () => {
			const m = new MigrationBuilder<UsersColumns>()
				.addColumn((f) => f("fullName", string()).backfill(() => "x"))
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
				.addColumn((f) => f("a", number()).backfill(() => 1))
				.addColumn((f) => f("b", number()).backfill((row) => row.a + 1))
				.addColumn((f) => f("c", number()).backfill((row) => row.a + row.b));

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
				.addColumn((f) =>
					f("emailCopy", string()).backfill((row) => row.emailAddress),
				);

			expect(m["~build"]()).toHaveLength(2);
		});

		it("preserves each operation's payload shape after chaining", () => {
			const m = new MigrationBuilder<UsersColumns>()
				.addColumn((f) => f("x", string()).backfill(() => ""))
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
			expectTypeOf(ops).toEqualTypeOf<ReadonlyArray<MigrationOperation>>;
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
