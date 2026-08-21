import type { Table } from "@/table";

/**
 * Creates a lightweight mock `Table` reference suitable for building columns in
 * unit tests without a real adapter.
 *
 * A `Column` only reads `.name` and calls `toString()` at construction time
 * (e.g. to derive its id), so a minimal object cast to `Table` is sufficient.
 *
 * @internal
 */
export const createMockTableReference = <
	const TTableName extends string = string,
>(
	name: TTableName = "Test" as TTableName,
): Table<TTableName> =>
	({
		name,
		toString() {
			return name;
		},
	}) as unknown as Table<TTableName>;
