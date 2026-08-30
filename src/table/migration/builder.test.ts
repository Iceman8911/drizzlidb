/** biome-ignore-all lint/suspicious/noExplicitAny: <tests stuff> */
import { describe, expect, expectTypeOf, it } from "bun:test";
import { bigint } from "@/column/bigint";
import { boolean } from "@/column/boolean";
import { number } from "@/column/number";
import { serial } from "@/column/serial";
import { string } from "@/column/string";
import { createTable } from "@/entrypoints";
import { DrizzlidbErrorCodeEnum } from "@/error";
import { expectToThrowDrizzlidbError } from "@/error/test";
import {
	createIdxName,
	IDX_BUILDER_INITIALIZERS,
	type IdxName,
	type SecondaryKeyRecord,
} from "@/table/index-builder";
import { MigrationBuilder, type MigrationOperation } from "./builder";

// Runtime guards in the builder only check what a single migration can't
// change: the primary-key set (fixed for the migration's lifetime) and
// serial-ness (a static property of the column builder). Everything else —
// whether an index name exists, whether a column is still present, name
// collisions — depends on where you are in the operation chain, so the
// executor validates it at migration time and the `this:` parameters cover it
// at compile time. Don't add chain-relative checks to the runtime guards.

const usersTable = createTable(
	"users",
	{
		age: number(),
		email: string(),
		firstName: string(),
		id: serial(),
		lastName: string(),
	},
	({ id, email, firstName, lastName }, { pk, unique, index }) => [
		pk().on(id),
		unique().on(email),
		index().on(firstName, lastName),
	],
);

const legacyUsersTable = createTable(
	"legacy_users",
	{ id: serial() },
	(cols, helpers) => [helpers.pk().on(cols.id)],
);

// Non-serial composite PK, for guards the usersTable can't reach (its only PK
// column is serial, so type and runtime errors always coincide there).
const postsTable = createTable(
	"Posts",
	{
		postId: number(),
		title: string(),
		userId: number(),
	},
	({ postId, userId }, { pk }) => [pk().on(postId, userId)],
);

type UsersColumns = typeof usersTable.columns;
type UsersPrimaryKey = typeof usersTable.pk;
type UsersIndexes = typeof usersTable.$inferSecondaryKeyRecord;

type SkRecordOf<T> =
	T extends MigrationBuilder<any, any, infer R extends SecondaryKeyRecord>
		? R
		: never;
type SkKeysOf<T> = keyof SkRecordOf<T>;

const newBuilder = () =>
	new MigrationBuilder<UsersColumns, UsersPrimaryKey, UsersIndexes>(usersTable);

const expectOp = <TType extends MigrationOperation["type"]>(
	m: MigrationBuilder<any, any, any>,
	type: TType,
): Extract<MigrationOperation, { type: TType }> => {
	const op = m["~build"]()[0];
	if (op?.type !== type) throw new Error(`expected a '${type}' operation`);
	return op as never;
};

describe(MigrationBuilder, () => {
	describe("construction", () => {
		it("starts with no operations", () => {
			expect(newBuilder()["~build"]()).toHaveLength(0);
		});

		it("derives the PK set from the table when none is passed", () => {
			const m = newBuilder();

			m.dropColumn("age");

			expectToThrowDrizzlidbError(
				// @ts-expect-error — id is the serial PK column
				() => m.dropColumn("id"),
				DrizzlidbErrorCodeEnum.InvalidSchema,
			);
		});

		it("uses the passed PK set in place of the table's", () => {
			// Neither column is in the table's own PK; the passed set is what
			// makes them undroppable.
			const m = new MigrationBuilder<
				UsersColumns,
				UsersPrimaryKey,
				UsersIndexes
			>(usersTable, new Set(["age", "email"]));

			expectToThrowDrizzlidbError(
				() => m.dropColumn("age", "email"),
				DrizzlidbErrorCodeEnum.InvalidSchema,
			);
		});

		it("allows dropping columns outside the passed PK set", () => {
			const m = new MigrationBuilder<
				UsersColumns,
				UsersPrimaryKey,
				UsersIndexes
			>(usersTable, new Set(["email"]));

			m.dropColumn("age");

			expect(m["~build"]()).toHaveLength(1);
		});
	});

	const {
		addColumn,
		addIndex,
		alterColumn,
		dropColumn,
		dropIndex,
		renameColumn,
		renameIndex,
	} = MigrationBuilder.prototype;

	describe(addColumn, () => {
		it("stores the built column and a callback backfiller", () => {
			const builder = string();
			const m = newBuilder().addColumn(
				"fullName",
				builder,
				(row) => `${row.firstName} ${row.lastName}`,
			);

			const op = expectOp(m, "addColumn");
			expect(op.op.column).toEqual(builder["~build"](usersTable, "fullName"));

			if (op.op.backfiller.type !== "cb")
				throw new Error("expected a callback backfiller");
			const result: unknown = op.op.backfiller.cb({
				age: 1,
				email: "",
				firstName: "A",
				id: 2,
				lastName: "B",
			});
			expect(result).toBe("A B");
		});

		it("keeps a static backfiller value as-is under { type: 'val' }", () => {
			const op = expectOp(
				newBuilder().addColumn("score", number(), 42),
				"addColumn",
			);

			if (op.op.backfiller.type !== "val")
				throw new Error("expected a value backfiller");
			const val: unknown = op.op.backfiller.val;
			expect(val).toBe(42);
		});

		it("stores undefined for a generated column's backfiller value", () => {
			const op = expectOp(
				newBuilder().addColumn("autoId", number().generated("insert")),
				"addColumn",
			);

			if (op.op.backfiller.type !== "val")
				throw new Error("expected a value backfiller");
			expect(op.op.backfiller.val).toBeUndefined();
		});

		it("makes the backfiller optional for columns with a default", () => {
			const m = newBuilder().addColumn("name", string().default("anon"));

			expect(m["~build"]()).toHaveLength(1);
		});

		it("still stores an explicit backfiller for columns with a default", () => {
			const op = expectOp(
				newBuilder().addColumn("name", string().default("anon"), "explicit"),
				"addColumn",
			);

			if (op.op.backfiller.type !== "val")
				throw new Error("expected a value backfiller");
			const val: unknown = op.op.backfiller.val;
			expect(val).toBe("explicit");
		});

		it("accepts a null backfiller for nullable columns", () => {
			const op = expectOp(
				newBuilder().addColumn("maybe", string().nullable(), null),
				"addColumn",
			);

			if (op.op.backfiller.type !== "val")
				throw new Error("expected a value backfiller");
			expect(op.op.backfiller.val).toBeNull();
		});

		it("propagates the migrating table's name to the built column", () => {
			const builder = string();
			const m = new MigrationBuilder<
				UsersColumns,
				UsersPrimaryKey,
				UsersIndexes
			>(legacyUsersTable).addColumn("fullName", builder, () => "x");

			const op = expectOp(m, "addColumn");
			expect(op.op.column).toEqual(
				builder["~build"](legacyUsersTable, "fullName"),
			);
		});

		it("lets a second addColumn reference the first added column", () => {
			const m = newBuilder()
				.addColumn("fullName", string(), () => "x")
				.addColumn("upper", string(), (row) => row.fullName.toUpperCase());

			expect(m["~build"]()).toHaveLength(2);
		});

		it("types the backfiller's source row as the select shape", () => {
			newBuilder().addColumn("label", string(), (row) => {
				expectTypeOf(row).toEqualTypeOf<{
					age: number;
					email: string;
					firstName: string;
					id: number;
					lastName: string;
				}>();
				return row.firstName;
			});
		});

		it("rejects a name that already exists in the record", () => {
			// @ts-expect-error — "email" already exists in UsersColumns
			newBuilder().addColumn("email", string(), () => "x");
		});

		it("rejects serial column builders at runtime", () => {
			expectToThrowDrizzlidbError(
				// @ts-expect-error — serial columns are unsupported in migrations
				() => newBuilder().addColumn("bad", serial(), () => 0),
				DrizzlidbErrorCodeEnum.InvalidSchema,
			);
		});

		it("rejects omitting the backfiller for a required column", () => {
			// @ts-expect-error — a required column needs a backfiller
			newBuilder().addColumn("name", string());
		});

		it("rejects a backfiller for generated columns", () => {
			newBuilder().addColumn(
				"autoId",
				number().generated("insert"),
				// @ts-expect-error — generated columns have no insert shape
				() => 0,
			);
		});

		it("rejects a null backfiller for non-nullable columns", () => {
			newBuilder().addColumn(
				"name",
				string(),
				// @ts-expect-error — the column cannot hold null
				null,
			);
		});

		it("rejects a backfiller of the wrong value type", () => {
			newBuilder().addColumn(
				"count",
				number(),
				// @ts-expect-error — a number column can't take a string
				"not a number",
			);
		});
	});

	describe(dropColumn, () => {
		it("stores the dropped names in a set", () => {
			const single = expectOp(newBuilder().dropColumn("age"), "dropColumn");
			expect(single.op).toEqual(new Set(["age"]));

			const multi = expectOp(
				newBuilder().dropColumn("age", "email"),
				"dropColumn",
			);
			expect(multi.op).toEqual(new Set(["age", "email"]));
		});

		it("hides dropped columns from later calls", () => {
			const m = newBuilder().dropColumn("age", "email");

			m.dropColumn("firstName");

			// @ts-expect-error — age was already dropped
			m.dropColumn("age");

			expect(m["~build"]()).toHaveLength(3);
		});

		it("blocks addColumn backfillers from referencing a dropped column", () => {
			const m = newBuilder().dropColumn("age");

			m.addColumn(
				"copy",
				number(),
				// @ts-expect-error — age was dropped above
				(row) => row.age,
			);
		});

		it("drops the indexes that touch the dropped column", () => {
			const after = newBuilder().dropColumn("firstName");

			expectTypeOf<
				SkKeysOf<typeof after>
			>().toEqualTypeOf<"users_email_unique_idx">();
		});

		it("rejects dropping a column that isn't in the record", () => {
			// @ts-expect-error — "nonexistent" is not a column in UsersColumns
			newBuilder().dropColumn("nonexistent");
		});

		it("rejects dropping the serial PK column at compile and runtime", () => {
			// Serial columns are always PKs, so the runtime PK guard covers them;
			// dropColumn has no separate serial check.
			expectToThrowDrizzlidbError(
				// @ts-expect-error — id is a serial column
				() => newBuilder().dropColumn("id"),
				DrizzlidbErrorCodeEnum.InvalidSchema,
			);
		});

		it("rejects dropping a composite PK column", () => {
			const m = new MigrationBuilder<
				typeof postsTable.columns,
				typeof postsTable.pk,
				typeof postsTable.$inferSecondaryKeyRecord
			>(postsTable);

			expectToThrowDrizzlidbError(
				// @ts-expect-error — userId is part of the composite primary key
				() => m.dropColumn("userId"),
				DrizzlidbErrorCodeEnum.InvalidSchema,
			);
		});
	});

	describe(renameColumn, () => {
		it("stores the old and new names in the operation", () => {
			const op = expectOp(
				newBuilder().renameColumn("email", "emailAddress"),
				"renameColumn",
			);

			expect(op.op.oldName).toBe("email");
			expect(op.op.newName).toBe("emailAddress");
		});

		it("moves the column to the new name in the record", () => {
			const m = newBuilder().renameColumn("firstName", "givenName");

			// @ts-expect-error — firstName was renamed away
			m.dropColumn("firstName");

			m.addColumn("derived", string(), (row) => row.givenName);

			expect(m["~build"]()).toHaveLength(3);
		});

		it("hides the old name from later backfillers", () => {
			const m = newBuilder().renameColumn("email", "emailAddress");

			m.addColumn(
				"dup",
				string(),
				// @ts-expect-error — email is gone, renamed to emailAddress
				(row) => row.email,
			);
		});

		it("keeps the column's type under the new name", () => {
			const m = newBuilder().renameColumn("age", "yearsOld");

			m.addColumn("doubled", number(), (row) => row.yearsOld * 2);
		});

		it("renames the column-likes inside surviving indexes", () => {
			const after = newBuilder().renameColumn("email", "emailAddress");

			type SkRecord = SkRecordOf<typeof after>;
			expectTypeOf<
				SkRecord["users_email_unique_idx"]["columnLikes"][0]["name"]
			>().toEqualTypeOf<"emailAddress">();
		});

		it("rejects renaming onto a name that already exists", () => {
			// @ts-expect-error — lastName already exists in the record
			newBuilder().renameColumn("email", "lastName");
		});

		it("rejects renaming a serial column at compile and runtime", () => {
			expectToThrowDrizzlidbError(
				// @ts-expect-error — id is a serial column
				() => newBuilder().renameColumn("id", "newId"),
				DrizzlidbErrorCodeEnum.InvalidSchema,
			);
		});

		it("pins the runtime message for a non-serial PK rename", () => {
			const m = new MigrationBuilder<
				typeof postsTable.columns,
				typeof postsTable.pk,
				typeof postsTable.$inferSecondaryKeyRecord
			>(postsTable);

			const err = expectToThrowDrizzlidbError(
				// @ts-expect-error — postId is part of the primary key
				() => m.renameColumn("postId", "post_id"),
				DrizzlidbErrorCodeEnum.InvalidSchema,
			);

			// The type-level guard reports the PK conflict, but the runtime guard
			// reuses the serial message for every PK column. A dedicated PK
			// message (matching alterColumn/dropColumn) is queued as a follow-up;
			// this pins current behavior so that swap is a visible change.
			expect(err.message).toContain("Serial column 'postId' is unsupported");
		});

		it("allows chaining renames on different columns", () => {
			const m = newBuilder()
				.renameColumn("email", "emailAddress")
				.renameColumn("firstName", "givenName")
				.renameColumn("lastName", "familyName");

			const ops = m["~build"]();
			expect(ops).toHaveLength(3);
			expect(ops.every((o) => o.type === "renameColumn")).toBe(true);
		});

		it("lets a later dropColumn use the new name", () => {
			const m = newBuilder()
				.renameColumn("email", "emailAddress")
				.dropColumn("emailAddress");

			expect(m["~build"]()).toHaveLength(2);
		});
	});

	describe(alterColumn, () => {
		it("stores the built column and no transformer when none is passed", () => {
			const builder = number().nullable();
			const m = newBuilder().alterColumn("age", builder);

			const op = expectOp(m, "alterColumn");
			expect(op.op.column).toEqual(builder["~build"](usersTable, "age"));
			expect(op.op.transform).toBeUndefined();
		});

		it("stores the transformer and leaves it callable", () => {
			const transformer = (old: number) => BigInt(old);
			const m = newBuilder().alterColumn("age", bigint(), transformer);

			const op = expectOp(m, "alterColumn");
			const transform: unknown = op.op.transform;
			expect(transform).toBe(transformer);
			expect(op.op.transform?.(5)).toBe(5n);
		});

		it("leaves the transformer optional when the select shape stays compatible", () => {
			const without = newBuilder().alterColumn("age", number().nullable());
			expect(without["~build"]()).toHaveLength(1);

			const withTransform = expectOp(
				newBuilder().alterColumn("age", number(), (n) => n * 2),
				"alterColumn",
			);
			expect(withTransform.op.transform).toBeDefined();
		});

		it("requires a transformer when the base type changes", () => {
			const m = newBuilder().alterColumn("age", bigint(), (old) => BigInt(old));

			const op = expectOp(m, "alterColumn");
			expect(op.op.column.name).toBe("age");
		});

		it("accepts narrowing the column via enum with a transformer", () => {
			const m = newBuilder().alterColumn(
				"email",
				string().enum("a", "b"),
				(old) => (old === "a" ? "a" : "b"),
			);

			expect(m["~build"]()).toHaveLength(1);
		});

		it("allows altering to a generated column without a transformer", () => {
			const op = expectOp(
				newBuilder().alterColumn("age", number().generated("insert")),
				"alterColumn",
			);
			expect(op.op.transform).toBeUndefined();
		});

		it("rejects a transformer when altering to a generated column", () => {
			newBuilder().alterColumn(
				"age",
				number().generated("insert"),
				// @ts-expect-error — generated columns have no insert shape
				() => 0,
			);
		});

		it("reflects the altered column in the record for later backfillers", () => {
			const m = newBuilder().alterColumn("age", bigint(), (n) => BigInt(n));

			m.addColumn("doubled", bigint(), (row) => row.age * 2n);

			expect(m["~build"]()).toHaveLength(2);
		});

		it("propagates an alternate table name to the built column", () => {
			const builder = bigint();
			const m = new MigrationBuilder<
				UsersColumns,
				UsersPrimaryKey,
				UsersIndexes
			>(legacyUsersTable).alterColumn("age", builder, (n) => BigInt(n));

			const op = expectOp(m, "alterColumn");
			expect(op.op.column).toEqual(builder["~build"](legacyUsersTable, "age"));
		});

		it("drops the column's indexes when the new column isn't indexable", () => {
			const after = newBuilder().alterColumn(
				"email",
				boolean(),
				(old) => old === "a",
			);

			expectTypeOf<
				SkKeysOf<typeof after>
			>().toEqualTypeOf<"users_firstName_lastName_idx">();
		});

		it("keeps and rewrites index column-likes when the type family survives", () => {
			const after = newBuilder().alterColumn(
				"email",
				string().nullable(),
				(old) => (old ? old : null),
			);

			expectTypeOf<SkKeysOf<typeof after>>().toEqualTypeOf<
				"users_email_unique_idx" | "users_firstName_lastName_idx"
			>();
			type SkRecord = SkRecordOf<typeof after>;
			expectTypeOf<
				SkRecord["users_email_unique_idx"]["columnLikes"][0]["name"]
			>().not.toBeNever();
		});

		it("supports chaining alters on different columns", () => {
			const m = newBuilder()
				.alterColumn("age", bigint(), (n) => BigInt(n))
				.alterColumn("email", string().nullable());

			const ops = m["~build"]();
			expect(ops).toHaveLength(2);
			expect(ops.every((o) => o.type === "alterColumn")).toBe(true);
		});

		it("rejects altering a column that isn't in the record", () => {
			// @ts-expect-error — "foo" is not a column in UsersColumns
			newBuilder().alterColumn("foo", number());
		});

		it("rejects altering a composite PK column at compile and runtime", () => {
			const m = new MigrationBuilder<
				typeof postsTable.columns,
				typeof postsTable.pk,
				typeof postsTable.$inferSecondaryKeyRecord
			>(postsTable);

			expectToThrowDrizzlidbError(
				// @ts-expect-error — postId is part of the primary key
				() => m.alterColumn("postId", string(), String),
				DrizzlidbErrorCodeEnum.InvalidSchema,
			);
		});

		it("rejects altering the serial PK column at compile and runtime", () => {
			expectToThrowDrizzlidbError(
				// @ts-expect-error — id is a serial column
				() => newBuilder().alterColumn("id", number()),
				DrizzlidbErrorCodeEnum.InvalidSchema,
			);
		});

		it("rejects altering a column into a serial column at runtime", () => {
			// The target builder's serial-ness isn't checked at the type level,
			// so this runtime guard is the only defense here.
			expectToThrowDrizzlidbError(
				() => newBuilder().alterColumn("age", serial()),
				DrizzlidbErrorCodeEnum.InvalidSchema,
			);
		});

		it("rejects omitting the transformer when the base type changes", () => {
			// @ts-expect-error — number → bigint needs a data transformer
			newBuilder().alterColumn("age", bigint());
		});

		it("rejects a transformer returning the wrong type", () => {
			newBuilder().alterColumn(
				"age",
				bigint(),
				// @ts-expect-error — the bigint column can't take a string
				() => "not a bigint",
			);
		});
	});

	describe(addIndex, () => {
		it("stores an index-builder callback that produces the given indexes", () => {
			const op = expectOp(
				newBuilder().addIndex((cols, { idx }) => [idx().on(cols.age)]),
				"addIndex",
			);

			// The stored callback yields builders; the executor builds them.
			const built = op
				.op(usersTable.columns, IDX_BUILDER_INITIALIZERS)
				.map((b) => b["~build"]());
			const [first] = built;
			if (!first || !("name" in first))
				throw new Error("expected a named index");
			expect(first.name).toBe(createIdxName("users_age_idx"));
		});

		it("supports composite indexes", () => {
			const op = expectOp(
				newBuilder().addIndex((cols, { idx }) => [
					idx().on(cols.age, cols.email),
				]),
				"addIndex",
			);

			const built = op
				.op(usersTable.columns, IDX_BUILDER_INITIALIZERS)
				.map((b) => b["~build"]());
			const [first] = built;
			if (!first || !("name" in first))
				throw new Error("expected a named index");
			expect(first.name).toBe(createIdxName("users_age_email_idx"));
		});

		it("adds the generated name to the secondary-key record", () => {
			const after = newBuilder().addIndex((cols, { index }) => [
				index().on(cols.age),
			]);

			expectTypeOf<SkKeysOf<typeof after>>().toEqualTypeOf<
				| "users_email_unique_idx"
				| "users_firstName_lastName_idx"
				| "users_age_idx"
			>();
		});

		it("does not change the column-record type", () => {
			const m = newBuilder().addIndex((cols, { uniq }) => [
				uniq().on(cols.email, cols.id),
			]);

			m.dropColumn("age");
			expect(m["~build"]()).toHaveLength(2);
		});

		it("passes the typed columns record into the callback", () => {
			newBuilder().addIndex((cols, { idx }) => {
				expectTypeOf(cols).toEqualTypeOf<UsersColumns>();
				return [idx().on(cols.email)];
			});
		});
	});

	describe(dropIndex, () => {
		it("stores the dropped names in a set of idx names", () => {
			const single = expectOp(
				newBuilder().dropIndex("users_email_unique_idx"),
				"dropIndex",
			);
			expect(single.op).toEqual(
				new Set([createIdxName("users_email_unique_idx")]),
			);

			const multi = expectOp(
				newBuilder().dropIndex(
					"users_email_unique_idx",
					"users_firstName_lastName_idx",
				),
				"dropIndex",
			);
			expect(multi.op).toEqual(
				new Set([
					createIdxName("users_email_unique_idx"),
					createIdxName("users_firstName_lastName_idx"),
				]),
			);
		});

		it("removes the name from the secondary-key record", () => {
			const after = newBuilder().dropIndex("users_email_unique_idx");

			expectTypeOf<
				SkKeysOf<typeof after>
			>().toEqualTypeOf<"users_firstName_lastName_idx">();
		});

		it("leaves an empty record when the last index is dropped", () => {
			const after = newBuilder()
				.dropIndex("users_email_unique_idx")
				.dropIndex("users_firstName_lastName_idx");

			expectTypeOf<SkKeysOf<typeof after>>().toEqualTypeOf<never>();
		});

		it("keeps the column record untouched", () => {
			const m = newBuilder().dropIndex("users_email_unique_idx");

			m.dropColumn("age");
			expect(m["~build"]()).toHaveLength(2);
		});
	});

	describe(renameIndex, () => {
		// renameIndex has no runtime guard on purpose: whether an index name
		// exists depends on the chain position, which only the executor knows at
		// migration time. The `this:` parameter is the compile-time guard here.

		it("stores both names in the operation", () => {
			const op = expectOp(
				newBuilder().renameIndex("users_email_unique_idx", "email_idx"),
				"renameIndex",
			);

			expect(op.op.oldName).toBe(createIdxName("users_email_unique_idx"));
			expect(op.op.newName).toBe(createIdxName("email_idx"));
		});

		it("moves the key in the secondary-key record", () => {
			const after = newBuilder().renameIndex(
				"users_email_unique_idx",
				"email_idx",
			);

			expectTypeOf<SkKeysOf<typeof after>>().toEqualTypeOf<
				"users_firstName_lastName_idx" | "email_idx"
			>();
		});

		it("keeps the index's column-likes under the new key", () => {
			const after = newBuilder().renameIndex(
				"users_email_unique_idx",
				"email_idx",
			);

			type Renamed = SkRecordOf<typeof after>;
			expectTypeOf<Renamed["email_idx"]["columnLikes"]>().toEqualTypeOf<
				UsersIndexes["users_email_unique_idx"]["columnLikes"]
			>();
			expectTypeOf<Renamed["email_idx"]["name"]>().toEqualTypeOf<
				IdxName<"email_idx">
			>();
		});

		it("accepts a self-rename and stores it as-is", () => {
			// A self-rename trips the overwrite guard at the type level; the
			// executor treats it as a no-op.
			const renamed =
				// @ts-expect-error — the new name already exists in the record
				newBuilder().renameIndex(
					"users_email_unique_idx",
					"users_email_unique_idx",
				);

			const op = expectOp(renamed, "renameIndex");
			expect(op.op.oldName).toBe(createIdxName("users_email_unique_idx"));
			expect(op.op.newName).toBe(createIdxName("users_email_unique_idx"));
		});

		it("rejects renaming onto an existing index name", () => {
			// @ts-expect-error — "users_firstName_lastName_idx" already exists
			newBuilder().renameIndex(
				"users_email_unique_idx",
				"users_firstName_lastName_idx",
			);
		});

		it("lets a later dropIndex use the new name", () => {
			const m = newBuilder()
				.renameIndex("users_email_unique_idx", "email_idx")
				.dropIndex("email_idx");

			expectTypeOf<
				SkKeysOf<typeof m>
			>().toEqualTypeOf<"users_firstName_lastName_idx">();
			expect(m["~build"]()).toHaveLength(2);
		});
	});

	describe(MigrationBuilder.prototype["~build"], () => {
		it("returns a readonly array of operations", () => {
			const ops = newBuilder().dropColumn("age")["~build"]();

			expectTypeOf(ops).toEqualTypeOf<ReadonlyArray<MigrationOperation>>();
			expect(ops).toHaveLength(1);
		});

		it("reflects operations added after a previous build", () => {
			const m = newBuilder();
			m.dropColumn("age");
			m["~build"]();
			m.dropColumn("email");

			expect(m["~build"]()).toHaveLength(2);
		});

		it("accumulates operations across chained calls", () => {
			const m = newBuilder().dropColumn("age").dropColumn("email");

			expect(m["~build"]()).toHaveLength(2);
		});
	});

	describe("mixed chaining", () => {
		it("preserves operation order across a chain touching every operation type", () => {
			const m = newBuilder()
				.addColumn("fullName", string(), () => "x")
				.dropColumn("age")
				.renameColumn("email", "emailAddress")
				.addIndex((cols, { idx }) => [idx().on(cols.firstName)])
				.dropIndex("users_firstName_lastName_idx")
				.renameIndex("users_email_unique_idx", "emailAddress_idx");

			expect(m["~build"]().map((o) => o.type)).toStrictEqual([
				"addColumn",
				"dropColumn",
				"renameColumn",
				"addIndex",
				"dropIndex",
				"renameIndex",
			]);
		});

		it("lets addColumn backfillers reference columns added earlier in the chain", () => {
			const m = newBuilder()
				.addColumn("a", number(), () => 1)
				.addColumn("b", number(), (row) => row.a + 1)
				.addColumn("c", number(), (row) => row.a + row.b);

			expect(m["~build"]()).toHaveLength(3);
		});

		it("rejects dropping a column that was renamed earlier in the chain", () => {
			const m = newBuilder().renameColumn("email", "emailAddress");

			// @ts-expect-error — email was renamed to emailAddress
			m.dropColumn("email");
		});

		it("lets addColumn reference a renamed column's new name", () => {
			const m = newBuilder()
				.renameColumn("email", "emailAddress")
				.addColumn("emailCopy", string(), (row) => row.emailAddress);

			expect(m["~build"]()).toHaveLength(2);
		});

		it("keeps each operation's payload intact after chaining", () => {
			const ops = newBuilder()
				.addColumn("x", string(), () => "")
				.dropColumn("age")
				["~build"]();
			const [add, drop] = ops;
			if (add?.type !== "addColumn" || drop?.type !== "dropColumn")
				throw new Error("unexpected operations");

			expect(add.op.column.name).toBe("x");
			expect(drop.op).toEqual(new Set(["age"]));
		});

		it("tracks the secondary-key record through a mixed chain", () => {
			const after = newBuilder()
				.dropIndex("users_email_unique_idx")
				.addIndex((cols, { uniq }) => [uniq().on(cols.age)])
				.renameIndex("users_firstName_lastName_idx", "name_idx");

			expectTypeOf<SkKeysOf<typeof after>>().toEqualTypeOf<
				"users_age_unique_idx" | "name_idx"
			>();
		});
	});
});
