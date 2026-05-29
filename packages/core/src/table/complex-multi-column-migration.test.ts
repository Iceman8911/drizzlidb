import { describe, expectTypeOf, it } from "bun:test";
import {
	array,
	bigint,
	binary,
	boolean,
	date,
	json,
	number,
	string,
} from "repo/column/index";
import { createTable } from "repo/table/table";
import type {
	AdapterValueBinary as IdbBinary,
	AdapterValueCompatible as IdbCompatible,
	AdapterValueDirectlyIndexable as IdbDirectlyIndexable,
	AdapterValueGetIndexablePaths as IdbGetIndexablePaths,
	AdapterValueJson as IdbJson,
	AdapterValuePrimitive as IdbPrimitive,
} from "../../../adapter/shared/adapter";

describe("Complex multi-column migrations (real-world-like)", () => {
	type Address = { street: string; city: string; zip: string };

	const Accounts = createTable("Accounts", {
		active: boolean().default({ value: true }),
		combinedName: string().computed((computer) =>
			computer
				.from(Accounts.cols.username, Accounts.cols.profile)
				.map((username, profile) =>
					profile
						? `Display: ${profile}. User: ${username}`
						: `User: ${username}`,
				),
		),
		createdAt: date().defaultNow(),
		email: string().nullable().default({ value: null }),
		flags: array().of(String).nullable(),
		id: number().primary().autoIncrement(),
		lastSeen: date().nullable(),
		profile: json<{ displayName: string }>().nullable(),
		rev: bigint().generated(),
		score: number().default({ value: 0 }),
		username: string(),
	});

	it("infers initial shapes correctly (key fields)", () => {
		type Infer = typeof Accounts.$infer;

		expectTypeOf<Infer["insert"]["username"]>().toEqualTypeOf<string>();
		expectTypeOf<Infer["insert"]["email"]>().toEqualTypeOf<
			string | null | undefined
		>();

		expectTypeOf<Infer["select"]["id"]>().toEqualTypeOf<number>();
		expectTypeOf<Infer["select"]["rev"]>().toEqualTypeOf<bigint>();
		expectTypeOf<Infer["select"]["createdAt"]>().toEqualTypeOf<Date>();
		expectTypeOf<Infer["select"]["active"]>().toEqualTypeOf<boolean>();
		expectTypeOf<Infer["select"]["combinedName"]>().toEqualTypeOf<string>();
	});
	it("applies complex migrations and preserves typing across chained changes", () => {
		const AccountsV1 = Accounts.migrate((m) =>
			m
				.add((cols, adder) =>
					adder
						.column("fullName", string())
						.from(cols.username, cols.profile)
						.map((username, profile) =>
							profile ? `${profile.displayName} (${username})` : username,
						)
						.build(),
				)
				.add((_cols, adder) =>
					adder
						.column("address", json<Address>().nullable())
						.from()
						.map(() => null)
						.build(),
				),
		);

		type V1 = typeof AccountsV1.$infer;

		expectTypeOf<V1["insert"]["fullName"]>().toEqualTypeOf<string>();
		expectTypeOf<V1["insert"]["address"]>().toEqualTypeOf<Address | null>();
		expectTypeOf<V1["select"]["fullName"]>().toEqualTypeOf<string>();
		expectTypeOf<V1["select"]["address"]>().toEqualTypeOf<Address | null>();

		const AccountsV2 = AccountsV1.migrate((m) =>
			m
				.add((cols, adder) =>
					adder
						.column("loginCount", bigint().default({ value: 0n }))
						.from(cols.rev)
						.map(() => 0n)
						.build(),
				)
				.add((_cols, adder) =>
					adder
						.column("status", string().enum("ok", "suspended").nullable())
						.from()
						.map(() => "ok")
						.build(),
				)
				.add((_cols, adder) =>
					adder
						.column("checksum", binary())
						.from()
						.map(() => new Uint8Array())
						.build(),
				)
				.drop((cols) => [cols.profile]),
		);

		type V2 = typeof AccountsV2.$infer;

		expectTypeOf<V2["insert"]["loginCount"]>().toEqualTypeOf<
			bigint | undefined
		>();
		expectTypeOf<V2["select"]["loginCount"]>().toEqualTypeOf<bigint>();
		expectTypeOf<V2["insert"]["status"]>().toEqualTypeOf<
			"ok" | "suspended" | null
		>();
		expectTypeOf<V2["select"]["checksum"]>().toEqualTypeOf<IdbBinary>();

		// Negative tests: ensure incorrect migration calls are rejected by types
		Accounts.migrate((m) =>
			m
				.add((_cols, adder) =>
					// @ts-expect-error can't re-declare existing column `username`
					adder
						.column("username", string())
						.map(() => "x")
						.build(),
				)
				.add((_cols, adder) =>
					// @ts-expect-error `.map()` requires `.from()` for required-insert columns
					adder
						.column("checksum2", binary())
						.map(() => new Uint8Array())
						.build(),
				)
				.add((_cols, adder) =>
					// @ts-expect-error non-nullable column without initializer
					adder.column("mustHave", string()).build(),
				)
				// @ts-expect-error can't drop non-existing column
				.drop((_cols) => AccountsV1.cols.nonExistent),
		);

		// V3: add meta, tagCounts, epoch; drop flags
		const AccountsV3 = AccountsV2.migrate((m) =>
			m
				.add((cols, adder) =>
					adder
						.column("meta", json<{ x: number }>().nullable())
						.from(cols.address, cols.status, cols.loginCount)
						.map((address, _status, loginCount) => ({
							x: address ? 1 : loginCount ? 1 : 0,
						}))
						.build(),
				)
				.add((cols, adder) =>
					adder
						.column(
							"tagCounts",
							array()
								.of(Number)
								.computed((computer) =>
									computer
										.from(cols.flags)
										.map((flags) => flags?.map(() => 1) ?? []),
								),
						)
						.build(),
				)
				.add((_cols, adder) =>
					adder.column("epoch", number().generated("always")).build(),
				)
				.drop((cols) => [cols.flags]),
		);

		type V3 = typeof AccountsV3.$infer;

		expectTypeOf<V3["select"]["epoch"]>().toEqualTypeOf<number>();
		expectTypeOf<V3["select"]["tagCounts"]>().toEqualTypeOf<number[]>();
		expectTypeOf<V3["select"]["meta"]>().toEqualTypeOf<{ x: number } | null>();

		// V4: re-normalize email, add lookupKey, add scoreHistory, drop address then re-add differently
		const AccountsV4 = AccountsV3.migrate((m) =>
			m
				.add((cols, adder) =>
					adder
						.column("emailNorm", string().nullable())
						.from(cols.email)
						.map((email) => (email ? (email as string).toLowerCase() : null))
						.build(),
				)
				.add((cols, adder) =>
					adder
						.column("lookupKey", binary())
						.from(cols.username, cols.id)
						.map(() => new Uint8Array())
						.build(),
				)
				.add((_cols, adder) =>
					adder
						.column("scoreHistory", array().of(Number))
						.from()
						.map(() => [])
						.build(),
				)
				.drop((cols) => [cols.address])
				.add((_cols, adder) =>
					adder
						.column("address", json<Address>().nullable())
						.from()
						.map(() => null)
						.build(),
				)
				.index((cols, { index, unique }) => [
					index(
						"accounts_v4_lookup_key_username_idx",
						cols.lookupKey,
						cols.username,
					),
					index("accounts_v4_last_seen_score_idx", cols.lastSeen, cols.score),
					unique(
						"accounts_v4_username_full_name_unique_idx",
						cols.username,
						cols.fullName,
					),
				]),
		);

		type V4 = typeof AccountsV4.$infer;

		expectTypeOf<V4["select"]["lookupKey"]>().toEqualTypeOf<IdbBinary>();
		expectTypeOf<V4["insert"]["scoreHistory"]>().toEqualTypeOf<number[]>();

		// V5: more chaining, dependant on newly added columns
		const AccountsV5 = AccountsV4.migrate((m) =>
			m
				.add((cols, adder) =>
					adder
						.column("lastSeenEpoch", number())
						.from(cols.lastSeen)
						.map((lastSeen) => (lastSeen ? lastSeen.getTime() : Date.now()))
						.build(),
				)
				.add((cols, adder) =>
					adder
						.column("flagsCount", number())
						.from(cols.tagCounts)
						.map((arr) => (arr ? arr.length : 0))
						.build(),
				)
				.add((cols, adder) =>
					adder
						.column("isActive", boolean())
						.from(cols.status, cols.active)
						.map((status, active) => (status === "suspended" ? false : active))
						.build(),
				)
				.drop((cols) => [cols.status, cols.loginCount]),
		);

		type V5 = typeof AccountsV5.$infer;

		expectTypeOf<V5["select"]["flagsCount"]>().toEqualTypeOf<number>();
		expectTypeOf<V5["insert"]["isActive"]>().toEqualTypeOf<boolean>();

		// Negative: attempt invalid operations that should be type errors
		AccountsV4.migrate((m) =>
			m
				.add((_cols, adder) =>
					// @ts-expect-error generated-only columns cannot use `.from()` or `.map()`
					adder
						.column("rev2", bigint().generated())
						.from()
						.map(() => 1n)
						.build(),
				)
				// @ts-expect-error can't drop non-existing column
				.drop((_cols) => AccountsV4.cols.nonExistent as unknown as never),
		);
	});
});
