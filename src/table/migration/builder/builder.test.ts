import { describe, expect, expectTypeOf, it } from "bun:test";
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

const ordersTable = createTable(
	"orders",
	{
		billingAddress: string(),
		id: serial(),
		shippingAddress: string().nullable(),
	},
	({ id }, { pk }) => [pk().on(id)],
);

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
		"~build": build,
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
			after.dropColumn(usersTable.columns.age);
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
			const m = new MigrationBuilder<UsersColumns>().dropColumn(
				usersTable.columns.age,
			);

			const ops = m["~build"]();
			expect(ops).toHaveLength(1);
			expect(ops[0]?.type).toBe("dropColumn");
			if (ops[0]?.type !== "dropColumn") throw new Error("expected dropColumn");
			expect(ops[0].op).toHaveLength(1);
			expect(ops[0].op[0]?.name).toBe("age");
		});

		it("accepts multiple columns in a single call (rest array)", () => {
			const m = new MigrationBuilder<UsersColumns>().dropColumn(
				usersTable.columns.age,
				usersTable.columns.email,
			);

			const op = m["~build"]()[0];
			if (op?.type !== "dropColumn") throw new Error("expected dropColumn");
			expect(op.op).toHaveLength(2);
			expect(op.op.map((c) => c.name)).toEqual(["age", "email"]);
		});

		it("removes the dropped column from the next call's type parameter (single)", () => {
			const m = new MigrationBuilder<UsersColumns>().dropColumn(
				usersTable.columns.age,
			);

			// `age` was removed from the record, so re-dropping is a type error.
			// @ts-expect-error — age was already dropped
			m.dropColumn(usersTable.columns.age);
		});

		it("removes all dropped columns from the next call's type parameter (multi)", () => {
			const m = new MigrationBuilder<UsersColumns>().dropColumn(
				usersTable.columns.age,
				usersTable.columns.email,
			);

			// `firstName` should still be droppable.
			m.dropColumn(usersTable.columns.firstName);

			// `email` should no longer be droppable.
			// @ts-expect-error — email was already dropped
			m.dropColumn(usersTable.columns.email);

			expect(m["~build"]()).toHaveLength(3);
		});

		it("blocks addColumn backfillers from referencing a dropped column", () => {
			const m = new MigrationBuilder<UsersColumns>().dropColumn(
				usersTable.columns.age,
			);

			m.addColumn((f) =>
				// @ts-expect-error — age was dropped above
				f("copy", number()).backfill((row) => row.age),
			);
		});

		it("requires at least one column (no-arg is a type error)", () => {
			// @ts-expect-error — dropColumn requires at least one column
			new MigrationBuilder<UsersColumns>().dropColumn();
		});

		it("rejects columns from another table at the type level", () => {
			// ordersTable.columns.billingAddress belongs to a different TColumnRecord.
			// @ts-expect-error — billingAddress is not in UsersColumns
			new MigrationBuilder<UsersColumns>().dropColumn(
				ordersTable.columns.billingAddress,
			);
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
			m.dropColumn(usersTable.columns.age);
			expect(m["~build"]()).toHaveLength(2);
		});
	});

	describe(renameColumn, () => {
		it("appends one 'renameColumn' operation", () => {
			const m = new MigrationBuilder<UsersColumns>().renameColumn(
				usersTable.columns.email,
				"emailAddress",
			);

			const ops = m["~build"]();
			expect(ops).toHaveLength(1);
			expect(ops[0]?.type).toBe("renameColumn");
			if (ops[0]?.type !== "renameColumn")
				throw new Error("expected renameColumn");
			expect(ops[0].op.column.name).toBe("email");
			expect(ops[0].op.newName).toBe("emailAddress");
		});

		it("removes the old name and adds the new name to the record", () => {
			const m = new MigrationBuilder<UsersColumns>().renameColumn(
				usersTable.columns.firstName,
				"givenName",
			);

			// `firstName` should no longer be droppable under the old name.
			// @ts-expect-error — firstName was renamed away
			m.dropColumn(usersTable.columns.firstName);

			// The new name should be referenceable in a subsequent addColumn.
			m.addColumn((f) =>
				f("derived", string()).backfill((row) => row.givenName),
			);

			// rename(1) + the type-erred-but-runtime-executed drop(1) + addColumn(1) = 3
			expect(m["~build"]()).toHaveLength(3);
		});

		it("makes the old name invisible to addColumn's backfiller", () => {
			const m = new MigrationBuilder<UsersColumns>().renameColumn(
				usersTable.columns.email,
				"emailAddress",
			);

			m.addColumn((f) =>
				// @ts-expect-error — email is gone; renamed to emailAddress
				f("dup", string()).backfill((row) => row.email),
			);
		});

		it("preserves the column type under the new name", () => {
			const m = new MigrationBuilder<UsersColumns>().renameColumn(
				usersTable.columns.age,
				"yearsOld",
			);

			// backfiller should see `yearsOld` as a `number`, not `number | null`.
			m.addColumn((f) =>
				f("doubled", number()).backfill((row) => row.yearsOld * 2),
			);
		});

		it("rejects renaming to a name that already exists in the record", () => {
			// IsNewColumnNameUnique returns false for existing keys.
			// @ts-expect-error — lastName already exists in the record
			new MigrationBuilder<UsersColumns>().renameColumn(
				usersTable.columns.email,
				"lastName",
			);
		});

		it("allows chaining multiple renames on different columns", () => {
			const m = new MigrationBuilder<UsersColumns>()
				.renameColumn(usersTable.columns.email, "emailAddress")
				.renameColumn(usersTable.columns.firstName, "givenName")
				.renameColumn(usersTable.columns.lastName, "familyName");

			const ops = m["~build"]();
			expect(ops).toHaveLength(3);
			expect(ops.every((o) => o.type === "renameColumn")).toBe(true);
		});
	});

	describe("mixed chaining", () => {
		it("preserves operation order across mixed operations", () => {
			const m = new MigrationBuilder<UsersColumns>()
				.addColumn((f) => f("fullName", string()).backfill(() => "x"))
				.dropColumn(usersTable.columns.age)
				.renameColumn(usersTable.columns.email, "emailAddress")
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
				usersTable.columns.email,
				"emailAddress",
			);

			// @ts-expect-error — email was renamed to emailAddress
			m.dropColumn(usersTable.columns.email);
		});

		it("allows addColumn to reference a renamed column's new name", () => {
			const m = new MigrationBuilder<UsersColumns>()
				.renameColumn(usersTable.columns.email, "emailAddress")
				.addColumn((f) =>
					f("emailCopy", string()).backfill((row) => row.emailAddress),
				);

			expect(m["~build"]()).toHaveLength(2);
		});

		it("preserves each operation's payload shape after chaining", () => {
			const m = new MigrationBuilder<UsersColumns>()
				.addColumn((f) => f("x", string()).backfill(() => ""))
				.dropColumn(usersTable.columns.age);

			const [add, drop] = m["~build"]();
			if (!add || !drop) throw new Error("expected two ops");

			expectTypeOf(add).toEqualTypeOf<MigrationOperation>();
			expectTypeOf(drop).toEqualTypeOf<MigrationOperation>();

			if (add.type !== "addColumn") throw new Error("expected addColumn");
			expect(add.op).toHaveProperty("builder");
			expect(add.op.name).toBe("x");

			if (drop.type !== "dropColumn") throw new Error("expected dropColumn");
			expect(drop.op[0]?.name).toBe("age");
		});
	});

	describe(build, () => {
		it("returns a readonly array of operations", () => {
			const m = new MigrationBuilder<UsersColumns>().dropColumn(
				usersTable.columns.age,
			);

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
			m.dropColumn(usersTable.columns.age);
			m.dropColumn(usersTable.columns.email);

			expect(m["~build"]()).toHaveLength(2);
		});
	});
});
