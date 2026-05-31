import { describe, expect, expectTypeOf, it } from "bun:test";
import { boolean, date, number, string } from "../column";
import { createTable } from "../table";
import { QueryBuilderContext } from "./context";
import { DeleteQueryBuilder } from "./delete";
import { InsertQueryBuilder } from "./insert";
import { SelectQueryBuilder } from "./select";
import { UpdateQueryBuilder } from "./update";

const UserTable = createTable("UserTable", {
	age: number().validate((age) => age > 0 || age <= 120),
	createdOn: date().defaultNow(),
	gender: string().enum("M", "F", "NB", "N/A"),
	id: number().primary().autoIncrement(),
	isVerified: boolean().default({ value: false }),
	name: string(),
	seed: number().generated("insert").readonly(),
});
type UserTableInsert = typeof UserTable.$infer.insert;
type UserTableSelect = typeof UserTable.$infer.select;
type UserTableUpdate = typeof UserTable.$infer.update;

describe(QueryBuilderContext.name, () => {});

describe(DeleteQueryBuilder.name, () => {});

describe(InsertQueryBuilder.name, () => {});

describe(SelectQueryBuilder.name, () => {});

describe(UpdateQueryBuilder.name, () => {});
