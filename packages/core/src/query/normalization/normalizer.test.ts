import { describe, expect, it } from "bun:test";
import { boolean, date, number, string } from "../../column";
import { createTable } from "../../table";
import { QueryConditionMethods } from "../conditions/where";
import { normalizeQuery } from "./normalizer";

const UserTable = createTable("users", {
	age: number(),
	createdAt: date(),
	email: string().unique(),
	id: number().primary(),
	isActive: boolean(),
	name: string(),
});

const { eq, gt, gte, lt, lte, and, or, not, inArray, like, ilike } =
	QueryConditionMethods;

// TODO
