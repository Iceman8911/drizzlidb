import {
	afterEach,
	beforeEach,
	describe,
	expect,
	expectTypeOf,
	it,
} from "bun:test";
import { InMemoryStorageDriver } from "@/adapter/memory";
import { boolean, date, number, serial, string } from "../column";
import { createDatabase, type DrizzlidbDatabase } from "../database";
import { createTable } from "../table";
import { QueryBuilderContext } from "./context";
import { DeleteQueryBuilder } from "./delete";
import { InsertQueryBuilder } from "./insert";
import { SelectQueryBuilder } from "./select";
import { UpdateQueryBuilder } from "./update";

const UserTable = createTable(
	"UserTable",
	{
		age: number().validate((age) => age > 0 && age <= 120),
		createdOn: date().defaultNow(),
		gender: string().enum("M", "F", "NB", "N/A"),
		id: serial(),
		isVerified: boolean().default(false),
		name: string(),
		seed: number().generated("insert").readonly(),
	},
	({ id }, { pk }) => [pk().on(id)],
);

type UserTable = typeof UserTable;
type UserTableInsert = UserTable["$inferInsert"];
type UserTableSelect = UserTable["$inferSelect"];
type UserTableUpdate = UserTable["$inferUpdate"];

let db!: DrizzlidbDatabase<[typeof UserTable]>;

beforeEach(async () => {
	db = await createDatabase({
		driver: InMemoryStorageDriver(),
		name: "test-db",
		tables: [UserTable],
	});
});

afterEach(() => db.destroy());

describe(QueryBuilderContext.name, () => {
	it("should propagate the table's type to the query builders", () => {
		const builderContext = db.from(UserTable);

		expect(builderContext).toBeInstanceOf(QueryBuilderContext);
		expectTypeOf(builderContext).toEqualTypeOf<QueryBuilderContext<UserTable>>;

		const deleteBuilder = builderContext.delete();
		expect(deleteBuilder).toBeInstanceOf(DeleteQueryBuilder);
		expectTypeOf(deleteBuilder).toEqualTypeOf<DeleteQueryBuilder<UserTable>>;

		const insertBuilder = builderContext.insert();
		expect(insertBuilder).toBeInstanceOf(InsertQueryBuilder);
		expectTypeOf(insertBuilder).toEqualTypeOf<InsertQueryBuilder<UserTable>>;

		const selectBuilder = builderContext.select();
		expect(selectBuilder).toBeInstanceOf(SelectQueryBuilder);
		expectTypeOf(selectBuilder).toEqualTypeOf<SelectQueryBuilder<UserTable>>;

		const updateBuilder = builderContext.update();
		expect(updateBuilder).toBeInstanceOf(UpdateQueryBuilder);
		expectTypeOf(updateBuilder).toEqualTypeOf<UpdateQueryBuilder<UserTable>>;
	});

	it("should reuse transactions or create them from adapters", () => {});
});

describe(DeleteQueryBuilder.name, () => {});

describe(InsertQueryBuilder.name, () => {});

describe(SelectQueryBuilder.name, () => {});

describe(UpdateQueryBuilder.name, () => {});
