import { MinimalEnumBuilder } from "better-ts-enum/minimal-enum";
import type { Result } from "@/result";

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
		column?: {
			/** The relevant columns existing before the violation */
			base: ReadonlyArray<string>;

			/** The conflicting columns in question */
			conflicts: ReadonlyArray<string>;
		};
	};
	[DrizzlidbErrorCodeEnum.TransactionError]: {
		reason: "inactive" | "aborted";
	};
	[DrizzlidbErrorCodeEnum.CodecError]: {
		/** operation */
		op: "encode" | "decode";
	};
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

	static toStr_(e: unknown): string {
		return e instanceof Error ? e.message : String(e);
	}

	/** Useful for exhaustive checking */
	static fromNever(
		impossibleState: never,
	): DrizzlidbError<typeof DrizzlidbErrorCodeEnum.InternalError> {
		return new DrizzlidbError({
			code: DrizzlidbErrorCodeEnum.InternalError,
			message: `Impossible state occurred. Got: ${impossibleState}`,
		});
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
				message: `Original error name: \`${e.name}\`. Original error message: \`${DrizzlidbError.toStr_(e)}\``,
			}) as never;

		return new DrizzlidbError({
			cause: e,
			code,
			message: DrizzlidbError.toStr_(e),
		}) as never;
	}
}

export type CreateDrizzlidbErrorMessage<Message extends string> =
	`⛔ Drizzlidb Error: \`${Message}\` ⛔`;

export type DrizzlidbErrorResult<
	TSuccess = unknown,
	TErrorCodes extends DrizzlidbErrorCodeEnum = DrizzlidbErrorCodeEnum,
> = Result<TSuccess, DrizzlidbError<TErrorCodes>>;
