import { describe, expectTypeOf, it } from "bun:test";
import { array } from "@/column/array";
import { bigint } from "@/column/bigint";
import { boolean } from "@/column/boolean";
import { bytes } from "@/column/bytes";
import { date } from "@/column/date";
import { json } from "@/column/json";
import { number } from "@/column/number";
import { serial } from "@/column/serial";
import { string } from "@/column/string";
import { createTable } from "@/entrypoints";

describe("Complex multi-column migrations (real-world-like)", () => {
	type Address = { street: string; city: string; zip: string };

	const Accounts = createTable(
		"Accounts",
		{
			active: boolean().default(true),
			combinedName: string().computed((computer) =>
				computer
					.from(Accounts.c.username, Accounts.c.profile)
					.map((username, profile) =>
						profile
							? `Display: ${profile.displayName}. User: ${username}`
							: `User: ${username}`,
					),
			),
			createdAt: date().defaultNow(),
			email: string().nullable().default(null),
			flags: array<string>().nullable(),
			id: serial(),
			lastSeen: date().nullable(),
			profile: json<{ displayName: string }>().nullable(),
			rev: bigint().generated(),
			score: number().default(0),
			username: string(),
		},
		({ id }, { pk }) => [pk().on(id)],
	);

	it("infers initial shapes correctly (key fields)", () => {
		expectTypeOf<
			(typeof Accounts)["$inferInsert"]["username"]
		>().toEqualTypeOf<string>();
		expectTypeOf<(typeof Accounts)["$inferInsert"]["email"]>().toEqualTypeOf<
			string | null | undefined
		>();

		expectTypeOf<
			(typeof Accounts)["$inferSelect"]["id"]
		>().toEqualTypeOf<number>();
		expectTypeOf<
			(typeof Accounts)["$inferSelect"]["rev"]
		>().toEqualTypeOf<bigint>();
		expectTypeOf<
			(typeof Accounts)["$inferSelect"]["createdAt"]
		>().toEqualTypeOf<Date>();
		expectTypeOf<
			(typeof Accounts)["$inferSelect"]["active"]
		>().toEqualTypeOf<boolean>();
		expectTypeOf<
			(typeof Accounts)["$inferSelect"]["combinedName"]
		>().toEqualTypeOf<string>();
	});
	it("applies complex migrations and preserves typing across chained changes", () => {
		const AccountsV1 = Accounts.migrate((m) =>
			m
				.addColumn("fullName", string(), (row) =>
					row.profile
						? `${row.profile.displayName} (${row.username})`
						: row.username,
				)
				.addColumn("address", json<Address>().nullable(), null),
		);

		expectTypeOf<
			(typeof AccountsV1)["$inferInsert"]["fullName"]
		>().toEqualTypeOf<string>();
		expectTypeOf<
			(typeof AccountsV1)["$inferInsert"]["address"]
		>().toEqualTypeOf<Address | null>();
		expectTypeOf<
			(typeof AccountsV1)["$inferSelect"]["fullName"]
		>().toEqualTypeOf<string>();
		expectTypeOf<
			(typeof AccountsV1)["$inferSelect"]["address"]
		>().toEqualTypeOf<Address | null>();

		const AccountsV2 = AccountsV1.migrate((m) =>
			m
				.addColumn("loginCount", bigint().default(0n), (row) => row.rev)
				.addColumn("status", string().enum("ok", "suspended").nullable(), "ok")
				.addColumn("checksum", bytes<Uint8Array>(), () => new Uint8Array())
				.dropColumn("profile"),
		);

		expectTypeOf<
			(typeof AccountsV2)["$inferInsert"]["loginCount"]
		>().toEqualTypeOf<bigint | undefined>();
		expectTypeOf<
			(typeof AccountsV2)["$inferSelect"]["loginCount"]
		>().toEqualTypeOf<bigint>();
		expectTypeOf<(typeof AccountsV2)["$inferInsert"]["status"]>().toEqualTypeOf<
			"ok" | "suspended" | null
		>();
		expectTypeOf<
			(typeof AccountsV2)["$inferSelect"]["checksum"]
		>().toEqualTypeOf<Uint8Array>();

		// Negative tests: ensure incorrect migration calls are rejected by types
		// @ts-expect-error — can't re-declare existing column `username`
		Accounts.migrate((m) => m.addColumn("username", string(), () => "x"));
		Accounts.migrate((m) =>
			// @ts-expect-error — generated columns have no input shape, so a backfiller is rejected
			m.addColumn("rev2", bigint().generated("always"), () => 1n),
		);
		// @ts-expect-error — non-nullable column without a default requires a backfiller
		Accounts.migrate((m) => m.addColumn("mustHave", string()));
		// @ts-expect-error — can't drop a non-existing column
		Accounts.migrate((m) => m.dropColumn("nonExistent"));

		// V3: add meta, tagCounts, epoch; drop flags
		const AccountsV3 = AccountsV2.migrate((m) =>
			m
				.addColumn("meta", json<{ x: number }>().nullable(), (row) => ({
					x: row.address ? 1 : row.loginCount !== null ? 1 : 0,
				}))
				.addColumn(
					"tagCounts",
					array<number>(),
					(row) => row.flags?.map(() => 1) ?? [],
				)
				.addColumn("epoch", number().generated("always"))
				.dropColumn("flags"),
		);

		expectTypeOf<
			(typeof AccountsV3)["$inferSelect"]["epoch"]
		>().toEqualTypeOf<number>();
		expectTypeOf<
			(typeof AccountsV3)["$inferSelect"]["tagCounts"]
		>().toEqualTypeOf<number[]>();
		expectTypeOf<(typeof AccountsV3)["$inferSelect"]["meta"]>().toEqualTypeOf<{
			x: number;
		} | null>();

		// V4: re-normalize email, add lookupKey, add scoreHistory, drop address then re-add differently
		const AccountsV4 = AccountsV3.migrate((m) =>
			m
				.addColumn("emailNorm", string().nullable(), (row) =>
					row.email ? row.email.toLowerCase() : null,
				)
				.addColumn("lookupKey", bytes<Uint8Array>(), () => new Uint8Array())
				.addColumn("scoreHistory", array<number>(), [])
				.dropColumn("address")
				.addColumn("address", json<Address>().nullable(), null)
				.addIndex((cols, { index, unique }) => [
					index("accounts_v4_lookup_key_username_idx").on(
						cols.lookupKey,
						cols.username,
					),
					index("accounts_v4_last_seen_score_idx").on(
						cols.lastSeen,
						cols.score,
					),
					unique("accounts_v4_username_full_name_unique_idx").on(
						cols.username,
						cols.fullName,
					),
				]),
		);

		expectTypeOf<
			(typeof AccountsV4)["$inferSelect"]["lookupKey"]
		>().toEqualTypeOf<Uint8Array>();
		expectTypeOf<
			(typeof AccountsV4)["$inferInsert"]["scoreHistory"]
		>().toEqualTypeOf<number[]>();

		// V5: more chaining, dependant on newly added columns
		const AccountsV5 = AccountsV4.migrate((m) =>
			m
				.addColumn("lastSeenEpoch", number(), (row) =>
					row.lastSeen ? row.lastSeen.getTime() : Date.now(),
				)
				.addColumn("flagsCount", number(), (row) =>
					row.tagCounts ? row.tagCounts.length : 0,
				)
				.addColumn("isActive", boolean(), (row) =>
					row.status === "suspended" ? false : row.active,
				)
				.dropColumn("status", "loginCount"),
		);

		expectTypeOf<
			(typeof AccountsV5)["$inferSelect"]["flagsCount"]
		>().toEqualTypeOf<number>();
		expectTypeOf<
			(typeof AccountsV5)["$inferInsert"]["isActive"]
		>().toEqualTypeOf<boolean>();

		// Negative: attempt invalid operations that should be type errors
		AccountsV4.migrate((m) =>
			// @ts-expect-error — generated columns have no input shape, so a backfiller is rejected
			m.addColumn("rev2", bigint().generated("always"), () => 1n),
		);
		// @ts-expect-error — can't drop a non-existing column
		AccountsV4.migrate((m) => m.dropColumn("nonExistent"));
	});
});
