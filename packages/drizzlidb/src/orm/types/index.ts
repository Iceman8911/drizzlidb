// import type { Table } from "../../schema/table";

// export interface Orm {
// 	/** Select a table to build and run a query for */
// 	from<TTable extends Table>(table: TTable): OrmQueryChooser<TTable>;

// 	/** Select multiple tables to explictly create transactions for.
// 	 *
// 	 * Ideal for running multiple queries without the cost of recreating new transactions
// 	 */
// 	transaction<TTable extends Table>(
// 		tables: ReadonlyArray<TTable>,
// 		mode: "r" | "rw"
// 		transaction: (cb: Orm) => Promise<void>,
// 	): Promise<void>;
// }

// export interface OrmQueryChooser<TTable extends Table> {
// 	select(): unknown;

// 	update(): unknown;

// 	insert(): unknown;

// 	// upsert(): unknown

// 	delete(): unknown;

// 	count(): unknown;
// }
