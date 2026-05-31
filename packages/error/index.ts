import { expect } from "bun:test";
import type { Result } from "@repo/result";
import { MinimalEnumBuilder } from "better-ts-enum/minimal-enum";

/**
 * Discriminated error codes for Drizzlidb.
 */
export const DrizzlidbErrorCodeEnum = MinimalEnumBuilder.new({
	valueType: "key",
})
	/** Thrown when incompatible column configurations exist like missing primary constraints */
	.$("InvalidSchema")

	/** The query builder produced something impossible or unsupported */
	.$("InvalidQuery")

	/** User input failed column-level validation before storage */
	.$("ValidationError")

	/** Unique / Primary-key / Nullability rules were violated */
	.$("ConstraintViolation")

	/** A transaction could not be used or completed */
	.$("TransactionError")

	/** Column value encoding / decoding failed */
	.$("CodecError")

	/** An error occurred during table migration. */
	.$("MigrationError")

	/** Catch-all for any errors surfaced by adapter implementations */
	.$("AdapterError")

	/** Impossible state or library bug */
	.$("InternalError")
	.build();

export type DrizzlidbErrorCodeEnum =
	typeof DrizzlidbErrorCodeEnum.$.infer.values;

export type DrizzlidbErrorDetailsMap = {
	[DrizzlidbErrorCodeEnum.InvalidSchema]: never;
	[DrizzlidbErrorCodeEnum.InvalidQuery]: { operation?: string };
	[DrizzlidbErrorCodeEnum.ValidationError]: { field?: string };
	[DrizzlidbErrorCodeEnum.ConstraintViolation]: {
		kind: "primary-key" | "unique" | "nullability";
		table?: string;
		columns?: ReadonlyArray<string>;
	};
	[DrizzlidbErrorCodeEnum.TransactionError]: {
		reason: "inactive" | "aborted";
	};
	[DrizzlidbErrorCodeEnum.CodecError]: { operation: "encode" | "decode" };
	[DrizzlidbErrorCodeEnum.MigrationError]: {
		table: string;
		operation: "add" | "drop";

		/** Migration is split into stages where operations run.
		 *
		 * - "index" -> Migrating index structures
		 * - "data" -> Migration column data
		 */
		stage: "index" | "data";
	};
	[DrizzlidbErrorCodeEnum.AdapterError]: never;
	[DrizzlidbErrorCodeEnum.InternalError]: never;
};

/**
 * Single discriminated error class for Drizzlidb.
 */
export class DrizzlidbError<
	C extends DrizzlidbErrorCodeEnum = DrizzlidbErrorCodeEnum,
> extends Error {
	readonly code: C;
	readonly details?: DrizzlidbErrorDetailsMap[C];
	override readonly name = "DrizzlidbError" as const;

	constructor({
		code,
		details,
		message,
		cause,
	}: {
		/** Original / related error */
		cause?: unknown;
		code: C;
		details?: DrizzlidbErrorDetailsMap[C];
		message: string;
	}) {
		super(message, { cause });
		this.code = code;
		this.details = details;
	}

	static #toStr(e: unknown): string {
		return e instanceof Error ? e.message : String(e);
	}

	static toErr<
		TErr,
		TCode extends
			DrizzlidbErrorCodeEnum = typeof DrizzlidbErrorCodeEnum.InternalError,
	>(
		e: TErr,
		code: TCode = DrizzlidbErrorCodeEnum.InternalError as TCode,
	): TErr extends DrizzlidbError ? TErr : DrizzlidbError<TCode> {
		if (e instanceof DrizzlidbError) return e as never;

		if (e instanceof Error)
			return new DrizzlidbError({
				cause: e,
				code,
				message: `Original error name: \`${e.name}\`\n\n Original error message: \`${DrizzlidbError.#toStr(e)}\``,
			}) as never;

		return new DrizzlidbError({
			cause: e,
			code,
			message: DrizzlidbError.#toStr(e),
		}) as never;
	}
}

export type DrizzlidbErrorResult<
	TSuccess = unknown,
	TErrorCodes extends DrizzlidbErrorCodeEnum = DrizzlidbErrorCodeEnum,
> = Result<TSuccess, DrizzlidbError<TErrorCodes>>;
/** Used during testing to ensure errors are thrown with the right codes */

export const expectToThrowDrizzlidbError = (
	fn: () => unknown,
	code: DrizzlidbErrorCodeEnum,
): DrizzlidbError => {
	let err: unknown = null;

	try {
		fn();
	} catch (e) {
		err = e;
	}

	expect(err).toBeInstanceOf(DrizzlidbError);
	expect((err as DrizzlidbError).code).toBe(code);

	return err as DrizzlidbError;
};

export const expectToThrowDrizzlidbErrorAsync = async (
	fn: () => Promise<unknown>,
	code: DrizzlidbErrorCodeEnum,
): Promise<DrizzlidbError> => {
	let err: unknown = null;

	try {
		await fn();
	} catch (e) {
		err = e;
	}

	expect(err).toBeInstanceOf(DrizzlidbError);
	expect((err as DrizzlidbError).code).toBe(code);

	return err as DrizzlidbError;
};
