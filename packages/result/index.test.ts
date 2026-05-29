import { describe, expect, expectTypeOf, it } from "bun:test";

import * as Result from "./index";

class ExampleError extends Error {
	constructor(message = "example error") {
		super(message);
		this.name = "ExampleError";
	}
}

describe("Result", () => {
	it("creates ok and err results with the expected runtime tags", () => {
		const ok = Result.ok(123);
		const err = Result.err(new ExampleError("boom"));

		expect(ok.ok).toBe(true);
		expect(err.ok).toBe(false);
		expect(Result.isOk(ok)).toBe(true);
		expect(Result.isErr(ok)).toBe(false);
		expect(Result.isOk(err)).toBe(false);
		expect(Result.isErr(err)).toBe(true);
	});

	it("unwraps ok values and falls back only for err values", () => {
		const ok = Result.ok("value");
		const err = Result.err(new ExampleError("missing"));

		expect(Result.unwrap(ok)).toBe("value");
		expect(Result.unwrapOr(ok, "fallback")).toBe("value");
		expect(Result.unwrapOr(err, "fallback")).toBe("fallback");
	});

	it("throws the stored error instance when unwrapping an err", () => {
		const error = new ExampleError("boom");
		const result = Result.err(error);

		expect(() => Result.unwrap(result)).toThrow(error);
	});

	it("maps ok values and does not execute err-only callbacks", () => {
		let called = false;
		const ok = Result.ok(2);
		const mapped = Result.map(ok, (value) => value * 3);
		const err = Result.err(new ExampleError("boom"));
		const skipped = Result.map(err, () => {
			called = true;
			return 99;
		});

		expect(Result.unwrap(mapped)).toBe(6);
		expect(skipped).toBe(err);
		expect(called).toBe(false);
	});

	it("maps errors and leaves ok values untouched", () => {
		let called = false;
		const ok = Result.ok("stable");
		const passthrough = Result.mapErr(ok, () => {
			called = true;
			return new ExampleError("next");
		});
		const err = Result.err(new ExampleError("boom"));
		const mapped = Result.mapErr(
			err,
			(error) => new TypeError(`${error.message}!`),
		);

		expect(passthrough).toBe(ok);
		expect(called).toBe(false);
		expect(mapped.ok).toBe(false);
		expect(() => Result.unwrap(mapped)).toThrow(TypeError);
		expect(Result.unwrapOr(mapped, "fallback")).toBe("fallback");
	});

	it("chains successful results with andThen", () => {
		const chained = Result.andThen(Result.ok(8), (value) => {
			if (value % 2 !== 0) return Result.err(new ExampleError("odd"));
			return Result.ok(value / 2);
		});

		expect(chained.ok).toBe(true);
		expect(Result.unwrap(chained)).toBe(4);
	});

	it("short-circuits andThen for err values", () => {
		let called = false;
		const err = Result.err(new ExampleError("boom"));
		const chained = Result.andThen(err, () => {
			called = true;
			return Result.ok(99);
		});

		expect(chained).toBe(err);
		expect(called).toBe(false);
	});

	it("narrows to ok and err branches at the type level", () => {
		const result =
			Math.random() > 0.5 ? Result.ok(1) : Result.err(new ExampleError("boom"));

		if (Result.isOk(result)) {
			expectTypeOf(result.ok).toEqualTypeOf<true>();
			expectTypeOf(result.value).toEqualTypeOf<number>();
			expectTypeOf(Result.unwrap(result)).toEqualTypeOf<number>();
		} else {
			expectTypeOf(result.ok).toEqualTypeOf<false>();
			expectTypeOf(result.error).toEqualTypeOf<ExampleError>();
			expect(Result.unwrapOr(result, 123)).toBe(123);
		}
	});

	it("preserves inference across map, mapErr, and andThen", () => {
		const ok = Result.ok({ id: 1 as const, name: "Ada" });
		const mapped = Result.map(ok, (value) => value.name.length);
		const transformedErr = Result.mapErr(
			Result.err(new ExampleError("boom")),
			(error) => new TypeError(error.message),
		);
		const chained = Result.andThen(Result.ok(10), (value) => {
			if (value > 5) return Result.ok(value.toString());
			return Result.err(new ExampleError("too small"));
		});

		expectTypeOf(ok).toEqualTypeOf<
			Result.Result<{ id: 1; name: string }, never>
		>();
		expectTypeOf(Result.unwrap(ok)).toEqualTypeOf<{ id: 1; name: string }>();
		expectTypeOf(mapped).toEqualTypeOf<Result.Result<number, never>>();
		expectTypeOf(Result.unwrap(mapped)).toEqualTypeOf<number>();
		expectTypeOf(transformedErr).toEqualTypeOf<
			Result.Result<never, TypeError>
		>();
		expectTypeOf(Result.unwrapOr(transformedErr, 0)).toEqualTypeOf<number>();
		expectTypeOf(chained).toEqualTypeOf<Result.Result<string, ExampleError>>();
		expectTypeOf(Result.unwrap(chained)).toEqualTypeOf<string>();
	});

	it("supports explicit err success typing for downstream chaining", () => {
		const err = Result.err(new ExampleError("boom"));
		const recovered = Result.map(err, (value) => `${value}!`);

		expectTypeOf(err).toEqualTypeOf<Result.Result<never, ExampleError>>();
		expectTypeOf(Result.unwrapOr(err, "fallback")).toEqualTypeOf<string>();
		expectTypeOf(recovered).toEqualTypeOf<
			Result.Result<string, ExampleError>
		>();
		expect(recovered.ok).toBe(false);
	});

	it("complex chaining: branching, error transformations, and type preservation", () => {
		class ParseError extends Error {
			readonly kind = "parse" as const;
			constructor(message?: string) {
				super(message);
				this.name = "ParseError";
			}
		}
		class ValidateError extends Error {
			readonly kind = "validate" as const;
			constructor(message?: string) {
				super(message);
				this.name = "ValidateError";
			}
		}

		const parse = (s: string) =>
			/^[0-9]+$/.test(s)
				? Result.ok(Number(s))
				: Result.err(new ParseError("not a number"));

		const validateEven = (n: number) =>
			n % 2 === 0 ? Result.ok(n) : Result.err(new ValidateError("odd"));

		// chain: parse -> validateEven -> map to string length
		const start = Result.ok("42");
		const chained = Result.andThen(start, (s) =>
			Result.andThen(parse(s), validateEven),
		);

		// transform error types to a shared Error subclass
		const normalized = Result.mapErr(
			chained,
			(e) => new Error(`chain:${e.message}`),
		);

		expectTypeOf(chained).toEqualTypeOf<
			Result.Result<number, ParseError | ValidateError>
		>();
		expectTypeOf(normalized).toEqualTypeOf<Result.Result<number, Error>>();
		expect(Result.isOk(chained)).toBe(true);
		expect(Result.unwrap(normalized)).toBe(42);
	});

	it("accumulate with early-exit using reduce and Results", () => {
		const inputs = ["1", "2", "x", "4"];

		const parseSafe = (s: string) =>
			/^[0-9]+$/.test(s) ? Result.ok(Number(s)) : Result.err(new Error("bad"));

		const sumResult = inputs.reduce<Result.Result<number, Error>>(
			(acc, cur) => {
				return Result.andThen(acc, (total) =>
					Result.map(parseSafe(cur), (v) => total + v),
				);
			},
			Result.ok(0),
		);

		expect(Result.isErr(sumResult)).toBe(true);
		expectTypeOf(sumResult).toEqualTypeOf<Result.Result<number, Error>>();
	});

	it("map to union types then further narrow safely", () => {
		const pick = (n: number) =>
			n > 0 ? Result.ok(n > 5 ? { n } : `${n}`) : Result.err(new Error("neg"));

		const r = Result.andThen(Result.ok(6), pick);

		if (Result.isOk(r)) {
			// runtime branch: r.value could be string | { n: number }
			if (typeof r.value === "string") {
				expectTypeOf(r.value).toEqualTypeOf<string>();
			} else {
				expectTypeOf(r.value).toEqualTypeOf<{ n: number }>();
			}
		}
		expectTypeOf(r).toEqualTypeOf<
			Result.Result<string | { n: number }, Error>
		>();
	});

	it("orElse recovers only from errors and preserves ok values", () => {
		class RecoverableError extends Error {
			readonly kind = "recoverable" as const;
		}

		const fromErr = Result.orElse(
			Result.err(new RecoverableError("nope")),
			() => Result.ok(123),
		);
		const fromOk = Result.orElse(Result.ok(999), () => Result.ok(123));

		expect(Result.unwrap(fromErr)).toBe(123);
		expect(Result.unwrap(fromOk)).toBe(999);
		expectTypeOf(fromErr).toEqualTypeOf<Result.Result<number, never>>();
		expectTypeOf(fromOk).toEqualTypeOf<Result.Result<number, never>>();
	});

	it("match handles both branches with precise output unions", () => {
		const okOut = Result.match(Result.ok(7), {
			err: (error: Error) => ({ kind: "err" as const, message: error.message }),
			ok: (value) => ({ doubled: value * 2, kind: "ok" as const }),
		});
		const errOut = Result.match(Result.err(new ExampleError("bad")), {
			err: (error) => ({ kind: "err" as const, message: error.message }),
			ok: (value: never) => ({ doubled: value, kind: "ok" as const }),
		});

		expect(okOut).toEqual({ doubled: 14, kind: "ok" });
		expect(errOut).toEqual({ kind: "err", message: "bad" });
		expectTypeOf(okOut).toEqualTypeOf<
			{ kind: "ok"; doubled: number } | { kind: "err"; message: string }
		>();
		expectTypeOf(errOut).toEqualTypeOf<
			{ kind: "ok"; doubled: never } | { kind: "err"; message: string }
		>();
	});

	it("tap and tapErr trigger side effects on the correct branch only", () => {
		const visited: string[] = [];
		const ok = Result.ok("value");
		const err = Result.err(new ExampleError("oops"));

		const okTapped = Result.tap(ok, (value) => {
			visited.push(`ok:${value}`);
		});
		const errTapSkipped = Result.tap(err, () => {
			visited.push("ok:should-not-run");
		});

		const okErrTapSkipped = Result.tapErr(ok, () => {
			visited.push("err:should-not-run");
		});
		const errTapped = Result.tapErr(err, (error) => {
			visited.push(`err:${error.message}`);
		});

		expect(okTapped).toBe(ok);
		expect(errTapSkipped).toBe(err);
		expect(okErrTapSkipped).toBe(ok);
		expect(errTapped).toBe(err);
		expect(visited).toEqual(["ok:value", "err:oops"]);
	});

	it("expect unwraps ok and throws with contextual message for errors", () => {
		expect(Result.expect(Result.ok(12), "must be valid")).toBe(12);

		expect(() =>
			Result.expect(Result.err(new ExampleError("nope")), "failed"),
		).toThrow("failed: nope");
		expect(() =>
			Result.expect(Result.err("plain-string-error"), "failed"),
		).toThrow("failed");
	});

	it("unwrapOrElse computes fallback lazily from errors", () => {
		let calls = 0;
		const fromOk = Result.unwrapOrElse(Result.ok(50), () => {
			calls += 1;
			return 0;
		});
		const fromErr = Result.unwrapOrElse(
			Result.err(new ExampleError("fallback")),
			() => {
				calls += 1;
				return 404;
			},
		);

		expect(fromOk).toBe(50);
		expect(fromErr).toBe(404);
		expect(calls).toBe(1);
	});

	it("fromThrowable captures thrown values with and without mappers", () => {
		const success = Result.fromThrowable(
			() => JSON.parse('{"a":1}') as { a: number },
		);
		const mappedError = Result.fromThrowable(
			() => {
				throw new TypeError("bad-json");
			},
			(error) => ({ cause: error, kind: "parse" as const }),
		);
		const rawError = Result.fromThrowable(() => {
			throw "raw";
		});

		expect(Result.unwrap(success)).toEqual({ a: 1 });
		expect(Result.isErr(mappedError)).toBe(true);
		expect(Result.isErr(rawError)).toBe(true);
		expectTypeOf(success).toEqualTypeOf<
			Result.Result<{ a: number }, unknown>
		>();
		expectTypeOf(mappedError).toEqualTypeOf<
			Result.Result<never, { kind: "parse"; cause: unknown }>
		>();
		expectTypeOf(rawError).toEqualTypeOf<Result.Result<never, unknown>>();
	});

	it("all preserves tuple types and returns first error immediately", () => {
		class FirstError extends Error {
			readonly kind = "first" as const;
		}
		class SecondError extends Error {
			readonly kind = "second" as const;
		}

		const okTuple = Result.all([
			Result.ok(1 as const),
			Result.ok("two" as const),
		] as const);
		const firstError = Result.err(new FirstError("first"));
		const mixed = Result.all([
			Result.ok(123),
			firstError,
			Result.err(new SecondError("second")),
		] as const);

		expect(Result.unwrap(okTuple)).toEqual([1, "two"]);
		expect(mixed).toBe(firstError);
		expectTypeOf(okTuple).toEqualTypeOf<
			Result.Result<readonly [1, "two"], never>
		>();
		expectTypeOf(mixed).toEqualTypeOf<
			Result.Result<readonly [number, never, never], FirstError | SecondError>
		>();
	});

	it("composes a realistic pipeline across parse, validate, recover, and render", () => {
		type User = { age: number; name: string };
		type ValidationError =
			| { kind: "missing-name" }
			| { kind: "underage"; min: number };

		const parsePayload = (raw: string) =>
			Result.fromThrowable(
				() => JSON.parse(raw) as { age?: number; name?: string },
				(cause) => ({ cause, kind: "invalid-json" as const }),
			);

		const validate = (input: {
			age?: number;
			name?: string;
		}): Result.Result<User, ValidationError> => {
			if (!input.name) return Result.err({ kind: "missing-name" as const });
			if ((input.age ?? 0) < 18)
				return Result.err({ kind: "underage" as const, min: 18 });
			return Result.ok({ age: input.age ?? 0, name: input.name });
		};

		const buildGreeting = (raw: string) =>
			Result.match(
				Result.orElse(Result.andThen(parsePayload(raw), validate), (error) => {
					if (error.kind === "invalid-json") {
						return Result.ok({ age: 99, name: "fallback" });
					}
					return Result.err(error);
				}),
				{
					err: (error) => `ERR:${error.kind}`,
					ok: (user) => `OK:${user.name}:${user.age}`,
				},
			);

		expect(buildGreeting('{"name":"Ada","age":20}')).toBe("OK:Ada:20");
		expect(buildGreeting('{"name":"Ada","age":10}')).toBe("ERR:underage");
		expect(buildGreeting("not-json")).toBe("OK:fallback:99");
		expectTypeOf(buildGreeting).toEqualTypeOf<(raw: string) => string>();
	});
});
