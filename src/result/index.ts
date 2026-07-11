/** biome-ignore-all lint/suspicious/noExplicitAny: <Generics> */
export interface Ok<T> {
	readonly ok: true;
	readonly value: T;
}

export interface Err<E> {
	readonly error: E;
	readonly ok: false;
}

/**
 * Represents either a successful value (`Ok`) or an error (`Err`).
 *
 * @example
 * ```ts
 * const result: Result<number, Error> =
 *   Math.random() > 0.5
 *     ? ok(123)
 *     : err(new Error("Failed"));
 * ```
 */
export type Result<T, E> = Ok<T> | Err<E>;

/**
 * Creates a successful result.
 *
 * @example
 * ```ts
 * const result = ok(42);
 * // Result<number, never>
 * ```
 */
export function ok<TOk>(value: TOk): Result<TOk, never> {
	return { ok: true, value };
}

/**
 * Creates a failed result.
 *
 * @example
 * ```ts
 * const result = err(new Error("Something failed"));
 * // Result<never, Error>
 * ```
 */
export function err<TErr>(error: TErr): Result<never, TErr> {
	return { error, ok: false };
}

/**
 * Returns `true` if the result is an `Ok`.
 *
 * This is a TypeScript type guard and will narrow the result type.
 *
 * @example
 * ```ts
 * const result = ok(123);
 *
 * if (isOk(result)) {
 *   result.value; // number
 * }
 * ```
 */
export function isOk<TOk>(r: Result<TOk, unknown>): r is Ok<TOk> {
	return r.ok;
}

/**
 * Returns `true` if the result is an `Err`.
 *
 * This is a TypeScript type guard and will narrow the result type.
 *
 * @example
 * ```ts
 * const result = err("oops");
 *
 * if (isErr(result)) {
 *   result.error; // string
 * }
 * ```
 */
export function isErr<TErr>(r: Result<unknown, TErr>): r is Err<TErr> {
	return !r.ok;
}

/**
 * Transforms the success value of a result.
 *
 * If the result is an `Err`, the error is returned unchanged.
 *
 * Use this for pure synchronous transformations that cannot fail.
 *
 * @example
 * ```ts
 * const result = map(ok(2), x => x * 10);
 * // Ok(20)
 * ```
 *
 * @example
 * ```ts
 * const result = map(err("fail"), x => x * 10);
 * // Err("fail")
 * ```
 */
export function map<TOk, TErr, TNewOk>(
	r: Result<TOk, TErr>,
	fn: (v: TOk) => TNewOk,
): Result<TNewOk, TErr> {
	return r.ok ? { ok: true, value: fn(r.value) } : r;
}

/**
 * Transforms the error value of a result.
 *
 * If the result is an `Ok`, the value is returned unchanged.
 *
 * Useful for:
 * - error normalization
 * - wrapping lower-level errors
 * - converting external errors into domain errors
 *
 * @example
 * ```ts
 * const result = mapErr(
 *   err(new Error("DB failed")),
 *   error => ({
 *     type: "database",
 *     cause: error,
 *   }),
 * );
 * ```
 */
export function mapErr<TOk, TErr, TNewErr>(
	r: Result<TOk, TErr>,
	fn: (e: TErr) => TNewErr,
): Result<TOk, TNewErr> {
	return r.ok ? r : { error: fn(r.error), ok: false };
}

/**
 * Chains together multiple fallible operations.
 *
 * If the result is `Ok`, the callback is executed.
 * If the result is `Err`, the original error is returned unchanged.
 *
 * Unlike `map`, the callback itself may fail and return another `Result`.
 *
 * Error types are unioned together automatically.
 *
 * @example
 * ```ts
 * const parse = (s: string): Result<number, "parse_error"> =>
 *   isNaN(Number(s))
 *     ? err("parse_error")
 *     : ok(Number(s));
 *
 * const validate = (
 *   n: number,
 * ): Result<number, "negative_number"> =>
 *   n < 0
 *     ? err("negative_number")
 *     : ok(n);
 *
 * const result = andThen(
 *   parse("42"),
 *   validate,
 * );
 *
 * // Result<number, "parse_error" | "negative_number">
 * ```
 */
export function andThen<TOk, TErr, TNewOk, TNewErr>(
	r: Result<TOk, TErr>,
	fn: (v: TOk) => Result<TNewOk, TNewErr>,
): Result<TNewOk, TErr | TNewErr> {
	return r.ok ? fn(r.value) : r;
}

/**
 * Recovers from an error by providing another result.
 *
 * This is the error-side equivalent of `andThen`.
 *
 * If the original result is `Ok`, it is returned unchanged.
 * If the result is `Err`, the recovery callback is executed.
 *
 * @example
 * ```ts
 * const result = orElse(
 *   err("network_failed"),
 *   () => ok("fallback"),
 * );
 *
 * // Ok("fallback")
 * ```
 */
export function orElse<TOk, TErr, TNewOk, TNewErr>(
	r: Result<TOk, TErr>,
	fn: (e: TErr) => Result<TNewOk, TNewErr>,
): Result<TNewOk | TOk, TNewErr> {
	return r.ok ? r : fn(r.error);
}

/**
 * Exhaustively handles both success and error branches.
 *
 * This is often the cleanest way to convert a `Result`
 * into another value.
 *
 * @example
 * ```ts
 * const message = match(result, {
 *   ok: value => `Value: ${value}`,
 *   err: error => `Error: ${error}`,
 * });
 * ```
 */
export function match<TOk, TErr, TMatchOk, TMatchErr>(
	r: Result<TOk, TErr>,
	branches: {
		ok: (value: TOk) => TMatchOk;
		err: (error: TErr) => TMatchErr;
	},
): TMatchOk | TMatchErr {
	return r.ok ? branches.ok(r.value) : branches.err(r.error);
}

/**
 * Performs a side effect on a successful result.
 *
 * The original result is returned unchanged.
 *
 * Useful for:
 * - logging
 * - metrics
 * - debugging
 *
 * @example
 * ```ts
 * const result = tap(
 *   ok(123),
 *   value => console.log(value),
 * );
 * ```
 */
export function tap<TOk, TErr>(
	r: Result<TOk, TErr>,
	fn: (value: TOk) => void,
): Result<TOk, TErr> {
	if (r.ok) fn(r.value);
	return r;
}

/**
 * Performs a side effect on an error result.
 *
 * The original result is returned unchanged.
 *
 * Useful for:
 * - error logging
 * - diagnostics
 * - telemetry
 *
 * @example
 * ```ts
 * tapErr(
 *   err("failed"),
 *   error => console.error(error),
 * );
 * ```
 */
export function tapErr<TOk, TErr>(
	r: Result<TOk, TErr>,
	fn: (error: TErr) => void,
): Result<TOk, TErr> {
	if (!r.ok) fn(r.error);
	return r;
}

/**
 * Extracts the success value from a result.
 *
 * Throws the error if the result is `Err`.
 *
 * Prefer explicit error handling in application code.
 * `unwrap` is most appropriate for:
 * - tests
 * - internal invariants
 * - impossible states
 *
 * @throws The contained error value.
 *
 * @example
 * ```ts
 * const value = unwrap(ok(123));
 * // 123
 * ```
 */
export function unwrap<TOk, TErr>(r: Result<TOk, TErr>): TOk {
	if (r.ok) return r.value;
	throw r.error;
}

/**
 * Extracts the success value from a result.
 *
 * Throws a new `Error` with a custom message if the result is `Err`.
 *
 * @example
 * ```ts
 * const value = expect(
 *   result,
 *   "Expected valid user data",
 * );
 * ```
 */
export function expect<TOk, TErr>(r: Result<TOk, TErr>, message: string): TOk {
	if (r.ok) return r.value;

	throw new Error(
		`${message}${r.error instanceof Error ? `: ${r.error.message}` : ""}`,
	);
}

/**
 * Returns the success value or a fallback value if the result is `Err`.
 *
 * @example
 * ```ts
 * const value = unwrapOr(
 *   err("failed"),
 *   123,
 * );
 *
 * // 123
 * ```
 */
export function unwrapOr<TOk, TErr>(r: Result<TOk, TErr>, fallback: TOk): TOk {
	return r.ok ? r.value : fallback;
}

/**
 * Returns the success value or computes a fallback value from the error.
 *
 * Useful when the fallback depends on the error itself.
 *
 * @example
 * ```ts
 * const value = unwrapOrElse(
 *   err("timeout"),
 *   error => error.length,
 * );
 * ```
 */
export function unwrapOrElse<TOk, TErr>(
	r: Result<TOk, TErr>,
	fn: (error: TErr) => TOk,
): TOk {
	return r.ok ? r.value : fn(r.error);
}

/**
 * Converts a throwing function into a `Result`.
 *
 * Useful at JavaScript interop boundaries where exceptions
 * may still occur.
 *
 * @example
 * ```ts
 * const result = fromThrowable(() =>
 *   JSON.parse('{"x":123}'),
 * );
 * ```
 *
 * @example
 * ```ts
 * const result = fromThrowable(
 *   () => JSON.parse(input),
 *   error => ({
 *     type: "parse_error",
 *     cause: error,
 *   }),
 * );
 * ```
 */
export function fromThrowable<TOk, TErr = unknown>(
	fn: () => TOk,
	mapError?: (error: unknown) => TErr,
): Result<TOk, TErr> {
	try {
		return {
			ok: true,
			value: fn(),
		};
	} catch (error) {
		return {
			error: mapError ? mapError(error) : (error as TErr),
			ok: false,
		};
	}
}

/**
 * Combines multiple results into a single result.
 *
 * If every result is `Ok`, returns a tuple containing all values.
 * If any result is `Err`, returns the first encountered error.
 *
 * Tuple types are preserved.
 *
 * @example
 * ```ts
 * const result = all([
 *   ok(123),
 *   ok("hello"),
 * ] as const);
 *
 * // Result<[123, "hello"], never>
 * ```
 *
 * @example
 * ```ts
 * const result = all([
 *   ok(123),
 *   err("failed"),
 * ]);
 *
 * // Err("failed")
 * ```
 */
export function all<const TResults extends readonly Result<any, any>[]>(
	results: TResults,
): Result<
	{
		[K in keyof TResults]: TResults[K] extends Result<infer U, any> ? U : never;
	},
	TResults[number] extends Result<any, infer E> ? E : never
> {
	const values: unknown[] = [];

	for (const result of results) {
		if (!result.ok) return result;

		values.push(result.value);
	}

	return {
		ok: true,
		value: values as never,
	};
}
