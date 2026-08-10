/** biome-ignore-all lint/style/noNonNullAssertion: <annoying in tests> */
import { describe, expect, it } from "bun:test";
import type { StorageTable, StorageTransaction } from "@/adapter/base";
import { InMemoryStorageDriver } from "@/adapter/memory";
import {
	getIdFromAdapterKey,
	getValueAtKeyPathInObject,
} from "@/adapter/shared";
import { DrizzlidbError, DrizzlidbErrorCodeEnum } from "@/error";
import { ColumnTypeEnum } from "@/shared/column";
import {
	array,
	bigint,
	binary,
	boolean,
	date,
	json,
	number,
	serial,
	string,
} from "../../column";
import { createTable } from "../../table";
import {
	EqualityCondition,
	NotCondition,
	type QueryCondition,
	QueryConditionMethods,
} from "../conditions/where";
import { normalizeQuery } from "../normalization/normalizer";
import { getArrayOfMatchesFromQuery } from "./array-of-matches";

const getRandomPoolSize = () => Math.round(Math.max(Math.random() * 50, 25));
const pickFrom = <T>(pool: ReadonlyArray<T>): T =>
	pool[Math.floor(Math.random() * pool.length)]!;

const RANDOM_NUMBER_POOL: number[] = Array.from(
	{ length: getRandomPoolSize() },
	() => Math.round(Math.random() * 100),
);
const getRandomNumber = () => pickFrom(RANDOM_NUMBER_POOL);

const RANDOM_BOOLEAN_POOL: boolean[] = [true, false, true, false, true];
const getRandomBoolean = () => pickFrom(RANDOM_BOOLEAN_POOL);

const RANDOM_DATE_POOL: Date[] = Array.from(
	{ length: getRandomPoolSize() },
	(_, i) =>
		new Date(Date.now() - Math.round(Math.random() * 365) * 86_400_000 - i),
);
const getRandomDate = () => pickFrom(RANDOM_DATE_POOL);

const SHORT_ID_POOL: string[] = [
	"alpha",
	"bravo",
	"charlie",
	"delta",
	"echo",
	"foxtrot",
	"golf",
	"hotel",
	"india",
	"juliet",
];
const HUMAN_STRING_POOL: string[] = [
	"hello world",
	"lorem ipsum dolor sit amet",
	"the quick brown fox",
	"a tale of two cities",
	"to be or not to be",
];
const RANDOM_STRING_POOL: string[] = Array.from(
	{ length: getRandomPoolSize() },
	() => `${pickFrom(SHORT_ID_POOL)}-${crypto.randomUUID().slice(0, 8)}`,
);
const getRandomString = () => pickFrom(RANDOM_STRING_POOL);
const getRandomHumanString = () => pickFrom(HUMAN_STRING_POOL);

const getRandomEnum = <T extends string>(...values: [T, ...T[]]): T => {
	return pickFrom(values);
};

const RANDOM_ARRAY_LENGTH_POOL: number[] = [0, 1, 2, 3, 4, 5];
const getRandomStringArray = (): string[] =>
	Array.from({ length: pickFrom(RANDOM_ARRAY_LENGTH_POOL) }, () =>
		pickFrom(RANDOM_STRING_POOL),
	);

const getRandomJson = <T>(make: () => T): T => make();

const getRandomNullable = <T>(make: () => T): T | null =>
	Math.random() < 0.2 ? null : make();

const UsersTable = createTable(
	"Users",
	{
		accountBalance: number(),
		age: number().nullable(),
		avatarUrl: string().nullable(),
		bio: string().nullable(),
		createdAt: date().defaultNow(),
		displayName: string().nullable(),
		email: string(),
		id: serial(),
		isActive: boolean().default(true),
		isAdmin: boolean().default(false),
		lastLoginAt: date().nullable(),
		referredByUserId: number().nullable(),
		reputation: number(),
		role: string().enum("user", "moderator", "admin").default("user"),
		updatedAt: date().defaultNow(),
		username: string(),
	},
	({ email, id, username }, { pk, unique }) => [
		pk().on(id),
		unique().on(email),
		unique().on(username),
	],
);
type UsersTable = typeof UsersTable.$infer.select;

const seedUsersTable = async (table: StorageTable<Omit<UsersTable, "id">>) => {
	await table.putMany(
		Array.from(
			{ length: Math.round(Math.max(50, Math.random() * 200)) },
			(_, rowIdx) => {
				// `email` and `username` are unique-indexed, so each row needs a
				// fresh UUID-derived value (the random pool is too small for
				// 50-200 rows and would trip the unique constraint).
				const uniqueTag = `${rowIdx}-${crypto.randomUUID()}`;
				const obj: Omit<UsersTable, "id"> = {
					accountBalance: getRandomNumber(),
					age: getRandomNumber(),
					avatarUrl: getRandomString(),
					bio: getRandomString(),
					createdAt: getRandomDate(),
					displayName: getRandomHumanString(),
					email: `email-${uniqueTag}`,
					isActive: getRandomBoolean(),
					isAdmin: getRandomBoolean(),
					lastLoginAt: getRandomDate(),
					referredByUserId: getRandomNumber(),
					reputation: getRandomNumber(),
					role: getRandomEnum("admin", "moderator", "user"),
					updatedAt: getRandomDate(),
					username: `user-${uniqueTag}`,
				};

				return { row: obj };
			},
		),
	);
};

const PostsTable = createTable(
	"Posts",
	{
		authorId: number(),
		content: string(),
		createdAt: date().defaultNow(),
		deletedAt: date().nullable(),
		likeCount: number().default(0),
		publishedAt: date().nullable(),
		seoMetadata: json<{ id: string }>()
			.index({ path: "id", type: ColumnTypeEnum.String })
			.nullable(),
		slug: string(),
		status: string().enum("draft", "published", "archived").default("draft"),
		tags: array(ColumnTypeEnum.String),
		title: string(),
		updatedAt: date().defaultNow(),
		// coverImage: binary().nullable(),
		viewCount: number().default(0),
	},
	(columns, { index, primary, unique }) => [
		// Composite primary key: (authorId, slug)
		primary("pk_post_author_slug", columns.authorId, columns.slug),
		// Composite unique index: (authorId, status) — both non-nullable
		unique("uq_post_author_status", columns.authorId, columns.status),
		// Composite regular index: (status, createdAt)
		index("idx_post_status_created", columns.status, columns.createdAt),
	],
);
type PostsTable = typeof PostsTable.$infer.select;

const seedPostsTable = async (table: StorageTable<PostsTable>) => {
	await table.putMany(
		Array.from(
			{ length: Math.round(Math.max(50, Math.random() * 200)) },
			(_, rowIdx) => {
				const obj: PostsTable = {
					// authorId MUST be unique across rows because of the composite
					// unique index `(authorId, status)`. Using the row index keeps it
					// unique without forcing a wider number pool.
					authorId: rowIdx,
					content: getRandomHumanString(),
					createdAt: getRandomDate(),
					deletedAt: getRandomNullable(() => getRandomDate()),
					likeCount: getRandomNumber(),
					publishedAt: getRandomNullable(() => getRandomDate()),
					seoMetadata: getRandomNullable(() => ({
						id: getRandomString(),
					})),
					// slug participates in the composite PK `(authorId, slug)` and
					// must be unique per row.
					slug: `slug-${rowIdx}-${crypto.randomUUID()}`,
					status: getRandomEnum("draft", "published", "archived"),
					tags: getRandomStringArray(),
					title: getRandomHumanString(),
					updatedAt: getRandomDate(),
					viewCount: getRandomNumber(),
				};

				return { row: obj };
			},
		),
	);
};

const AuditLogTable = createTable(
	"AuditLog",
	{
		action: string().enum("create", "update", "delete", "restore"),
		createdAt: date(),
		durationMs: number().nullable(),
		entityId: string(),
		entityType: string(),
		id: number(),
		// changes: json().nullable(),
		ipAddress: string().nullable(),
		isSystem: boolean().default(false),
		metadata: json<{ region: string; source: string }>()
			.index(
				{ path: "region", type: ColumnTypeEnum.String },
				{ path: "source", type: ColumnTypeEnum.String },
			)
			.nullable(),
		success: boolean(),
		tags: array(ColumnTypeEnum.String),
		userAgent: string().nullable(),
	},
	(columns, { index, path, primary, unique }) => [
		primary(
			"pk_audit_entity_time",
			columns.entityType,
			columns.entityId,
			columns.createdAt,
		),
		unique(
			"uq_audit_entity_action",
			columns.entityType,
			columns.entityId,
			columns.action,
		),
		index("idx_audit_system_created", columns.isSystem, columns.createdAt),
		index(
			"idx_audit_metadata_region",
			columns.metadata.keyPath("region"),
			columns.createdAt,
		),
	],
);
type AuditLogTable = typeof AuditLogTable.$infer.select;

const seedAuditLogTable = async (table: StorageTable<AuditLogTable>) => {
	await table.putMany(
		Array.from(
			{ length: Math.round(Math.max(50, Math.random() * 200)) },
			(_, rowIdx) => {
				const obj: AuditLogTable = {
					action: getRandomEnum("create", "update", "delete", "restore"),
					createdAt: getRandomDate(),
					durationMs: getRandomNullable(() => getRandomNumber()),
					// entityId participates in the composite PK and a composite
					// unique index, so it must be unique per row.
					entityId: `entity-${rowIdx}-${crypto.randomUUID()}`,
					entityType: getRandomEnum("user", "post", "comment"),
					id: getRandomNumber(),
					ipAddress: getRandomNullable(() => getRandomString()),
					isSystem: getRandomBoolean(),
					metadata: getRandomNullable(() => ({
						region: getRandomEnum("us-east", "us-west", "eu-west", "ap-south"),
						source: getRandomEnum("web", "mobile", "api", "cli"),
					})),
					success: getRandomBoolean(),
					tags: getRandomStringArray(),
					userAgent: getRandomNullable(() => getRandomHumanString()),
				};

				return { row: obj };
			},
		),
	);
};

const driver = InMemoryStorageDriver();

const adapter = await driver.open("array-of-matches-test", {
	async onUpgrade({ adapter, trx }) {
		await Promise.all(
			[UsersTable, PostsTable, AuditLogTable].map((table) =>
				table["~init"](adapter, trx),
			),
		);
	},
});

// Seed the tables AFTER the upgrade transaction completes. IndexedDB upgrade
// transactions auto-commit once `onUpgrade` returns control, so any writes
// performed inside the upgrade callback would race with the commit and fail
// with `ConstraintError`. A separate `readwrite` transaction after `open`
// resolves is the supported path for seeding.
await adapter.trx(
	[UsersTable.name, PostsTable.name, AuditLogTable.name],
	"readwrite",
	async (trx) => {
		await Promise.all([
			seedUsersTable(trx.table(UsersTable.name)),
			seedPostsTable(trx.table(PostsTable.name)),
			seedAuditLogTable(trx.table(AuditLogTable.name)),
		]);
	},
);

// --- getArrayOfMatchesFromQuery correctness suite -------------------------
//
// Each test runs the executor against the seeded adapter and compares the
// resulting PK-id set against a JS-filtered baseline built from `table.getAll()`
// in a separate readonly transaction. Ordering is intentionally NOT compared —
// that's covered by a separate ordering suite. Tests skip (not fail) when
// `normalizeQuery` collapses the input.

const { and, eq, gt, gte, inArray, isNull, like, lt, lte, or } =
	QueryConditionMethods;

/** Build a single-PK adapter-key id from a row (Users: id). */
const singlePkId = (row: Record<string, unknown>, pkKeyPath: string): string =>
	getIdFromAdapterKey(
		getValueAtKeyPathInObject(row, pkKeyPath) as Parameters<
			typeof getIdFromAdapterKey
		>[0],
	);

/** Build a composite-PK adapter-key id from a row (Posts, AuditLog). */
const compositePkId = (
	row: Record<string, unknown>,
	pkKeyPaths: readonly [string, ...string[]],
): string => {
	const parts = pkKeyPaths.map(
		(p) =>
			getValueAtKeyPathInObject(row, p) as Parameters<
				typeof getIdFromAdapterKey
			>[0],
	);
	return getIdFromAdapterKey(
		parts as Parameters<typeof getIdFromAdapterKey>[0],
	);
};

/**
 * Run a condition through the executor and return the PK-id set of the rows it
 * returns. Caller is responsible for normalizing `query` first.
 */
const runQueryAsIds = async (
	query: QueryCondition,
	tables: readonly [string, ...string[]],
): Promise<Set<string>> => {
	return adapter.trx(tables, "readonly", async (trx) => {
		const rows = await getArrayOfMatchesFromQuery({ query, trx });
		const out = new Set<string>();

		for (const row of rows) {
			out.add(getIdFromAdapterKey(getRowPkAdapterKey(row)));
		}

		return out;
	});
};

/**
 * Compute the expected PK-id set by reading the entire table and filtering with
 * a JS predicate. `pkKeyPaths` is supplied by the caller since each table has a
 * different PK shape.
 */
const jsBaselineAsIds = async <TRow extends Record<string, unknown>>(
	tableName: string,
	pkKeyPaths: readonly [string, ...string[]],
	predicate: (row: TRow) => boolean,
): Promise<Set<string>> => {
	return adapter.trx([tableName], "readonly", async (trx) => {
		const all = await trx.table<TRow>(tableName).getAll();
		const out = new Set<string>();
		const useComposite = pkKeyPaths.length > 1;

		for (const row of all) {
			if (!predicate(row)) continue;

			out.add(
				useComposite
					? compositePkId(row, pkKeyPaths)
					: singlePkId(row, pkKeyPaths[0]),
			);
		}

		return out;
	});
};

/**
 * Normalize a query, skipping the test when the normalizer collapses it to
 * `undefined`. Returns the normalized query or `null` to signal "skip".
 */
const safeNormalize = (query: QueryCondition): QueryCondition | null => {
	const normalized = normalizeQuery(query, 2);
	return normalized ?? null;
};

/** Assert two PK-id sets are equal regardless of insertion order. */
const expectSetsEqual = (
	actual: ReadonlySet<string>,
	expected: ReadonlySet<string>,
): void => {
	expect([...actual].sort()).toEqual([...expected].sort());
};

/**
 * Resolve a row's PK into an `AdapterValidKey` matching the executor's own
 * representation (used to dedupe rows in `dedupeRowsByPk`). Tables store PK
 * either as a single primitive value (Users `id`) or as an array of primitives
 * (Posts `(authorId, slug)`, AuditLog `(entityType, entityId, createdAt)`).
 */
const getRowPkAdapterKey = (
	row: Record<string, unknown>,
): Parameters<typeof getIdFromAdapterKey>[0] => {
	// Each table exposes its PK paths on the table instance. Since this helper
	// is called from inside `runQueryAsIds`, we don't have the table handle —
	// instead sniff PK shape by looking for known composite-PK column names.
	if ("authorId" in row && "slug" in row) {
		return [row.authorId, row.slug] as Parameters<
			typeof getIdFromAdapterKey
		>[0];
	}

	if ("entityType" in row && "entityId" in row && "createdAt" in row) {
		return [row.entityType, row.entityId, row.createdAt] as Parameters<
			typeof getIdFromAdapterKey
		>[0];
	}

	if ("id" in row) {
		return row.id as Parameters<typeof getIdFromAdapterKey>[0];
	}

	throw new Error(
		`Unrecognized row shape for PK extraction: ${JSON.stringify(Object.keys(row))}`,
	);
};

const USERS_PK = ["id"] as const satisfies readonly [string, ...string[]];
const POSTS_PK = ["authorId", "slug"] as const satisfies readonly [
	string,
	...string[],
];
const AUDIT_LOG_PK = [
	"entityType",
	"entityId",
	"createdAt",
] as const satisfies readonly [string, ...string[]];

describe("getArrayOfMatchesFromQuery — Users", () => {
	// PK lookup
	it("eq on PK id matches JS baseline", async () => {
		const value = getRandomNumber();
		const q = safeNormalize(eq(UsersTable.columns.id, value));

		if (!q) return;

		expectSetsEqual(
			await runQueryAsIds(q, [UsersTable.name]),
			await jsBaselineAsIds(UsersTable.name, USERS_PK, (r) => r.id === value),
		);
	});

	// Unique index path
	it("eq on email (unique) matches JS baseline", async () => {
		const value = getRandomString();
		const q = safeNormalize(eq(UsersTable.columns.email, value));

		if (!q) return;

		expectSetsEqual(
			await runQueryAsIds(q, [UsersTable.name]),
			await jsBaselineAsIds(
				UsersTable.name,
				USERS_PK,
				(r) => r.email === value,
			),
		);
	});

	// Non-indexed eq → full scan
	it("eq on role (no index) matches JS baseline", async () => {
		const value = getRandomEnum("user", "moderator", "admin");
		const q = safeNormalize(eq(UsersTable.columns.role, value));

		if (!q) return;

		expectSetsEqual(
			await runQueryAsIds(q, [UsersTable.name]),
			await jsBaselineAsIds(UsersTable.name, USERS_PK, (r) => r.role === value),
		);
	});

	// NOTE: boolean columns (`isActive`, `isAdmin`) are intentionally not
	// queried here. `getIdFromAdapterKey` does not handle `boolean` (it throws
	// when the underlying condition constructor calls it to build the condition
	// id), so equality conditions on boolean columns can't be built through the
	// public API. Booleans stay in the seed data for completeness but aren't
	// exercised by these tests.

	// Nullable column full-scan
	it("eq on nullable avatarUrl matches JS baseline", async () => {
		const value = getRandomString();
		const q = safeNormalize(eq(UsersTable.columns.avatarUrl, value));

		if (!q) return;

		expectSetsEqual(
			await runQueryAsIds(q, [UsersTable.name]),
			await jsBaselineAsIds(
				UsersTable.name,
				USERS_PK,
				(r) => r.avatarUrl === value,
			),
		);
	});

	// gt (full-scan, non-indexed number)
	it("gt on reputation matches JS baseline", async () => {
		const value = getRandomNumber();
		const q = safeNormalize(gt(UsersTable.columns.reputation, value));

		if (!q) return;

		expectSetsEqual(
			await runQueryAsIds(q, [UsersTable.name]),
			await jsBaselineAsIds(
				UsersTable.name,
				USERS_PK,
				(r) => (r.reputation as number) > value,
			),
		);
	});

	// gte (inclusive)
	it("gte on reputation matches JS baseline", async () => {
		const value = getRandomNumber();
		const q = safeNormalize(gte(UsersTable.columns.reputation, value));

		if (!q) return;

		expectSetsEqual(
			await runQueryAsIds(q, [UsersTable.name]),
			await jsBaselineAsIds(
				UsersTable.name,
				USERS_PK,
				(r) => (r.reputation as number) >= value,
			),
		);
	});

	// lt on nullable number
	it("lt on nullable age matches JS baseline", async () => {
		const value = getRandomNumber();
		const q = safeNormalize(lt(UsersTable.columns.age, value));

		if (!q) return;

		expectSetsEqual(
			await runQueryAsIds(q, [UsersTable.name]),
			await jsBaselineAsIds(
				UsersTable.name,
				USERS_PK,
				(r) => typeof r.age === "number" && r.age < value,
			),
		);
	});

	// lte on nullable number
	it("lte on nullable age matches JS baseline", async () => {
		const value = getRandomNumber();
		const q = safeNormalize(lte(UsersTable.columns.age, value));

		if (!q) return;

		expectSetsEqual(
			await runQueryAsIds(q, [UsersTable.name]),
			await jsBaselineAsIds(
				UsersTable.name,
				USERS_PK,
				(r) => typeof r.age === "number" && r.age <= value,
			),
		);
	});

	// inArray on non-indexed enum string
	it("inArray on role matches JS baseline", async () => {
		const values = getRandomEnum("user", "moderator", "admin");
		const q = safeNormalize(inArray(UsersTable.columns.role, [values]));

		if (!q) return;

		expectSetsEqual(
			await runQueryAsIds(q, [UsersTable.name]),
			await jsBaselineAsIds(
				UsersTable.name,
				USERS_PK,
				(r) => (r.role as string) === values,
			),
		);
	});

	// inArray with duplicates in the input array
	it("inArray on role with duplicate values matches JS baseline", async () => {
		const values: ["user", "user", "user"] = ["user", "user", "user"];
		const q = safeNormalize(inArray(UsersTable.columns.role, values));

		if (!q) return;

		expectSetsEqual(
			await runQueryAsIds(q, [UsersTable.name]),
			await jsBaselineAsIds(
				UsersTable.name,
				USERS_PK,
				(r) => (r.role as string) === "user",
			),
		);
	});

	// isNull on nullable string
	it("isNull on bio matches JS baseline", async () => {
		const q = safeNormalize(isNull(UsersTable.columns.bio));

		if (!q) return;

		expectSetsEqual(
			await runQueryAsIds(q, [UsersTable.name]),
			await jsBaselineAsIds(UsersTable.name, USERS_PK, (r) => r.bio === null),
		);
	});

	// like with anchored regex
	it("like on username (anchored prefix) matches JS baseline", async () => {
		const q = safeNormalize(like(UsersTable.columns.username, /^alpha-/));

		if (!q) return;

		expectSetsEqual(
			await runQueryAsIds(q, [UsersTable.name]),
			await jsBaselineAsIds(UsersTable.name, USERS_PK, (r) =>
				/^alpha-/.test(r.username as string),
			),
		);
	});

	// like with alternation
	it("like on username (alternation) matches JS baseline", async () => {
		const q = safeNormalize(like(UsersTable.columns.username, /bravo|charlie/));

		if (!q) return;

		expectSetsEqual(
			await runQueryAsIds(q, [UsersTable.name]),
			await jsBaselineAsIds(UsersTable.name, USERS_PK, (r) =>
				/bravo|charlie/.test(r.username as string),
			),
		);
	});
});

describe("getArrayOfMatchesFromQuery — Posts", () => {
	// eq on composite PK first column — should hit onCompositePrimary
	it("eq on composite PK first column matches JS baseline", async () => {
		const value = getRandomNumber();
		const q = safeNormalize(eq(PostsTable.columns.authorId, value));

		if (!q) return;

		expectSetsEqual(
			await runQueryAsIds(q, [PostsTable.name]),
			await jsBaselineAsIds(
				PostsTable.name,
				POSTS_PK,
				(r) => r.authorId === value,
			),
		);
	});

	// eq on composite PK second column only — no usable index, full-scan
	it("eq on composite PK second column falls back to full scan and matches JS baseline", async () => {
		const value = getRandomString();
		const q = safeNormalize(eq(PostsTable.columns.slug, value));

		if (!q) return;

		expectSetsEqual(
			await runQueryAsIds(q, [PostsTable.name]),
			await jsBaselineAsIds(PostsTable.name, POSTS_PK, (r) => r.slug === value),
		);
	});

	// eq on non-indexed enum
	it("eq on non-indexed status matches JS baseline", async () => {
		const value = getRandomEnum("draft", "published", "archived");
		const q = safeNormalize(eq(PostsTable.columns.status, value));

		if (!q) return;

		expectSetsEqual(
			await runQueryAsIds(q, [PostsTable.name]),
			await jsBaselineAsIds(
				PostsTable.name,
				POSTS_PK,
				(r) => r.status === value,
			),
		);
	});

	// gt on non-indexed number
	it("gt on viewCount matches JS baseline", async () => {
		const value = getRandomNumber();
		const q = safeNormalize(gt(PostsTable.columns.viewCount, value));

		if (!q) return;

		expectSetsEqual(
			await runQueryAsIds(q, [PostsTable.name]),
			await jsBaselineAsIds(
				PostsTable.name,
				POSTS_PK,
				(r) => (r.viewCount as number) > value,
			),
		);
	});

	// isNull on nullable json
	it("isNull on seoMetadata matches JS baseline", async () => {
		const q = safeNormalize(isNull(PostsTable.columns.seoMetadata));

		if (!q) return;

		expectSetsEqual(
			await runQueryAsIds(q, [PostsTable.name]),
			await jsBaselineAsIds(
				PostsTable.name,
				POSTS_PK,
				(r) => r.seoMetadata === null,
			),
		);
	});

	// isNull on nullable date
	it("isNull on publishedAt matches JS baseline", async () => {
		const q = safeNormalize(isNull(PostsTable.columns.publishedAt));

		if (!q) return;

		expectSetsEqual(
			await runQueryAsIds(q, [PostsTable.name]),
			await jsBaselineAsIds(
				PostsTable.name,
				POSTS_PK,
				(r) => r.publishedAt === null,
			),
		);
	});

	// Path query on json column with path index — eq on `seoMetadata.id`.
	// NOTE: use the `EqualityCondition` constructor directly here because TS
	// inference through `eq(path(col, "x"), value)` collapses `TPath` to `never`
	// (same pattern used in `where.test.ts`).
	it("eq on json path (seoMetadata.id) matches JS baseline", async () => {
		const value = getRandomString();
		const q = safeNormalize(
			new EqualityCondition(path(PostsTable.columns.seoMetadata, "id"), value),
		);

		if (!q) return;

		expectSetsEqual(
			await runQueryAsIds(q, [PostsTable.name]),
			await jsBaselineAsIds(PostsTable.name, POSTS_PK, (r) => {
				const meta = r.seoMetadata as { id: string } | null;
				return meta !== null && meta.id === value;
			}),
		);
	});
});

describe("getArrayOfMatchesFromQuery — AuditLog", () => {
	// eq on composite PK first column (entityType)
	it("eq on composite PK first column matches JS baseline", async () => {
		const value = getRandomEnum("user", "post", "comment");
		const q = safeNormalize(eq(AuditLogTable.columns.entityType, value));

		if (!q) return;

		expectSetsEqual(
			await runQueryAsIds(q, [AuditLogTable.name]),
			await jsBaselineAsIds(
				AuditLogTable.name,
				AUDIT_LOG_PK,
				(r) => r.entityType === value,
			),
		);
	});

	// eq on non-indexed boolean
	it("eq on success matches JS baseline", async () => {
		const value = getRandomBoolean();
		const q = safeNormalize(eq(AuditLogTable.columns.success, value));

		if (!q) return;

		expectSetsEqual(
			await runQueryAsIds(q, [AuditLogTable.name]),
			await jsBaselineAsIds(
				AuditLogTable.name,
				AUDIT_LOG_PK,
				(r) => r.success === value,
			),
		);
	});

	// gt on non-indexed date
	it("gt on createdAt matches JS baseline", async () => {
		const value = getRandomDate();
		const q = safeNormalize(gt(AuditLogTable.columns.createdAt, value));

		if (!q) return;

		expectSetsEqual(
			await runQueryAsIds(q, [AuditLogTable.name]),
			await jsBaselineAsIds(
				AuditLogTable.name,
				AUDIT_LOG_PK,
				(r) => (r.createdAt as Date) > value,
			),
		);
	});

	// isNull on nullable string
	it("isNull on ipAddress matches JS baseline", async () => {
		const q = safeNormalize(isNull(AuditLogTable.columns.ipAddress));

		if (!q) return;

		expectSetsEqual(
			await runQueryAsIds(q, [AuditLogTable.name]),
			await jsBaselineAsIds(
				AuditLogTable.name,
				AUDIT_LOG_PK,
				(r) => r.ipAddress === null,
			),
		);
	});

	// eq on enum
	it("eq on action matches JS baseline", async () => {
		const value = getRandomEnum("create", "update", "delete", "restore");
		const q = safeNormalize(eq(AuditLogTable.columns.action, value));

		if (!q) return;

		expectSetsEqual(
			await runQueryAsIds(q, [AuditLogTable.name]),
			await jsBaselineAsIds(
				AuditLogTable.name,
				AUDIT_LOG_PK,
				(r) => r.action === value,
			),
		);
	});
});

describe("getArrayOfMatchesFromQuery — logical conditions", () => {
	// and with 2 conditions, narrow-first (eq on enum < gt on number)
	it("and (eq role=user AND gt reputation>val) matches JS baseline", async () => {
		const value = getRandomNumber();
		const q = safeNormalize(
			and(
				eq(UsersTable.columns.role, "user"),
				gt(UsersTable.columns.reputation, value),
			),
		);

		if (!q) return;

		expectSetsEqual(
			await runQueryAsIds(q, [UsersTable.name]),
			await jsBaselineAsIds(UsersTable.name, USERS_PK, (r) => {
				return r.role === "user" && (r.reputation as number) > value;
			}),
		);
	});

	// and with 2 conditions, narrow-last (gt on number < eq on enum)
	it("and (gt reputation>val AND eq role=user) matches JS baseline", async () => {
		const value = getRandomNumber();
		const q = safeNormalize(
			and(
				gt(UsersTable.columns.reputation, value),
				eq(UsersTable.columns.role, "user"),
			),
		);

		if (!q) return;

		expectSetsEqual(
			await runQueryAsIds(q, [UsersTable.name]),
			await jsBaselineAsIds(UsersTable.name, USERS_PK, (r) => {
				return (r.reputation as number) > value && r.role === "user";
			}),
		);
	});

	// and with 3+ conditions
	it("and with 3 conditions matches JS baseline", async () => {
		const value = getRandomNumber();
		const q = safeNormalize(
			and(
				eq(UsersTable.columns.role, "user"),
				gt(UsersTable.columns.reputation, value),
				gt(UsersTable.columns.accountBalance, value),
			),
		);

		if (!q) return;

		expectSetsEqual(
			await runQueryAsIds(q, [UsersTable.name]),
			await jsBaselineAsIds(UsersTable.name, USERS_PK, (r) => {
				return (
					r.role === "user" &&
					(r.reputation as number) > value &&
					(r.accountBalance as number) > value
				);
			}),
		);
	});

	// and over nullable column with missing values
	it("and over nullable column matches JS baseline", async () => {
		const q = safeNormalize(
			and(eq(UsersTable.columns.role, "user"), isNull(UsersTable.columns.bio)),
		);

		if (!q) return;

		expectSetsEqual(
			await runQueryAsIds(q, [UsersTable.name]),
			await jsBaselineAsIds(
				UsersTable.name,
				USERS_PK,
				(r) => r.role === "user" && r.bio === null,
			),
		);
	});

	// or — simple union
	it("or (role=admin OR role=moderator) matches JS baseline", async () => {
		const q = safeNormalize(
			or(
				eq(UsersTable.columns.role, "admin"),
				eq(UsersTable.columns.role, "moderator"),
			),
		);

		if (!q) return;

		expectSetsEqual(
			await runQueryAsIds(q, [UsersTable.name]),
			await jsBaselineAsIds(UsersTable.name, USERS_PK, (r) => {
				const role = r.role as string;
				return role === "admin" || role === "moderator";
			}),
		);
	});

	// or on composite-PK table — exercises dedupeRowsByPk
	it("or (status=published OR likeCount>threshold) on Posts matches JS baseline", async () => {
		const threshold = getRandomNumber();
		const q = safeNormalize(
			or(
				eq(PostsTable.columns.status, "published"),
				gt(PostsTable.columns.likeCount, threshold),
			),
		);

		if (!q) return;

		expectSetsEqual(
			await runQueryAsIds(q, [PostsTable.name]),
			await jsBaselineAsIds(PostsTable.name, POSTS_PK, (r) => {
				return r.status === "published" || (r.likeCount as number) > threshold;
			}),
		);
	});

	// Nested: and(... or(...)) — exercises doesObjectFulfillConditions 'or' branch
	it("nested and(... or(...)) matches JS baseline", async () => {
		const value = getRandomNumber();
		const q = safeNormalize(
			and(
				eq(UsersTable.columns.role, "user"),
				or(
					gt(UsersTable.columns.reputation, value),
					gt(UsersTable.columns.accountBalance, value),
				),
			),
		);

		if (!q) return;

		expectSetsEqual(
			await runQueryAsIds(q, [UsersTable.name]),
			await jsBaselineAsIds(UsersTable.name, USERS_PK, (r) => {
				return (
					r.role === "user" &&
					((r.reputation as number) > value ||
						(r.accountBalance as number) > value)
				);
			}),
		);
	});

	// Nested: or(... and(...)) on Posts
	it("nested or(... and(...)) on Posts matches JS baseline", async () => {
		const value = getRandomNumber();
		const q = safeNormalize(
			or(
				and(
					eq(PostsTable.columns.status, "published"),
					gt(PostsTable.columns.viewCount, value),
				),
				eq(PostsTable.columns.status, "draft"),
			),
		);

		if (!q) return;

		expectSetsEqual(
			await runQueryAsIds(q, [PostsTable.name]),
			await jsBaselineAsIds(PostsTable.name, POSTS_PK, (r) => {
				const publishedAndHot =
					r.status === "published" && (r.viewCount as number) > value;
				const draft = r.status === "draft";
				return publishedAndHot || draft;
			}),
		);
	});
});

describe("getArrayOfMatchesFromQuery — un-normalized input throws", () => {
	// `not` should have been normalized away before reaching the executor.
	it("throws InternalError for un-normalized `not(eq(...))`", async () => {
		await adapter.trx([UsersTable.name], "readonly", async (trx) => {
			await expect(
				getArrayOfMatchesFromQuery({
					query: new NotCondition(eq(UsersTable.columns.role, "user")),
					trx,
				}),
			).rejects.toBeInstanceOf(DrizzlidbError);
		});
	});

	// Nested `and` → `and` should have been flattened.
	it("throws InternalError for nested `and(and(...))`", async () => {
		await adapter.trx([UsersTable.name], "readonly", async (trx) => {
			await expect(
				getArrayOfMatchesFromQuery({
					query: and(
						and(
							eq(UsersTable.columns.role, "user"),
							gt(UsersTable.columns.reputation, 0),
						),
					),
					trx,
				}),
			).rejects.toBeInstanceOf(DrizzlidbError);
		});
	});

	// `not` inside `or` sub-condition should have been normalized away.
	it("throws InternalError for `or(..., not(...))`", async () => {
		await adapter.trx([UsersTable.name], "readonly", async (trx) => {
			await expect(
				getArrayOfMatchesFromQuery({
					query: or(
						eq(UsersTable.columns.role, "user"),
						new NotCondition(gt(UsersTable.columns.reputation, 0)),
					),
					trx,
				}),
			).rejects.toBeInstanceOf(DrizzlidbError);
		});
	});

	// Top-level `not` outside any logical wrapper
	it("throws InternalError for top-level `not` condition", async () => {
		await adapter.trx([UsersTable.name], "readonly", async (trx) => {
			await expect(
				getArrayOfMatchesFromQuery({
					query: new NotCondition(eq(UsersTable.columns.role, "user")),
					trx,
				}),
			).rejects.toThrow(/should've been normalized away/i);
		});
	});

	// The thrown error code is specifically InternalError
	it("throws with DrizzlidbErrorCodeEnum.InternalError", async () => {
		await adapter.trx([UsersTable.name], "readonly", async (trx) => {
			try {
				await getArrayOfMatchesFromQuery({
					query: new NotCondition(eq(UsersTable.columns.role, "user")),
					trx,
				});
				throw new Error("Expected getArrayOfMatchesFromQuery to throw");
			} catch (err) {
				expect(err).toBeInstanceOf(DrizzlidbError);
				expect((err as DrizzlidbError).code).toBe(
					DrizzlidbErrorCodeEnum.InternalError,
				);
			}
		});
	});
});
