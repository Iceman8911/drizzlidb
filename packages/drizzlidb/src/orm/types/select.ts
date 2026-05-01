import type { PromisfyMethodReturnType } from "../../shared/types";

export interface OrmSelectQueryBuilder {
	where(): unknown;

	orderBy(): unknown;

	limit(num: number): unknown;

	offset(num: number): unknown;
}

/** For consuming / running built queries */
type OrmTerminalInterface<TTableRes> = PromisfyMethodReturnType<{
	/** Preferable for processing large amounts of data via an async iterator. */
	stream(): AsyncIterator<TTableRes>;

	/** Returns the first-matched data or undefined. */
	get(): TTableRes | undefined;

	/** Returns a readonly array of all matched data. */
	all(): ReadonlyArray<TTableRes>;

	/** Just runs the query without returning a result */
	run(): void;

	/**  */
	subscribe(
		cb: (
			arg: { unSubscribe: () => void } & Pick<
				OrmTerminalInterface<TTableRes>,
				"stream" | "run" | "get"
			>,
		) => void | Promise<void>,
	): void;
}>;
