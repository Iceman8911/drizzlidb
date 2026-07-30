import type { AdapterCompatibleValue } from "@/adapter/shared";

/** For columns that should convert the data they store during writes or reads.
 *
 * A codec, when present, ALWAYS transforms the value on write and on read — its
 * `encode`/`decode` run unconditionally. Columns that need this (e.g. to store a
 * key-compatible form) opt in via their builder config (`{ indexable: true }`),
 * which makes "this column can participate in indexes / primary keys" an explicit
 * schema-time declaration rather than an implicit runtime behavior.
 */
export interface ColumnCodec<
	TFrom = unknown,
	TTo extends AdapterCompatibleValue = AdapterCompatibleValue,
> {
	/** Converts the persisted db value back into the userland value. */
	decode(val: TTo): TFrom;

	/** Converts the userland value to an indexable one for persistence in the db. */
	encode(val: TFrom): TTo;

	/** To prevent mixups from "inconsistent" codec transformation, this will determine what codec method to use on the value.
	 *
	 * Should return `true` if `val` matched the userland value type
	 */
	isDecoded(val: unknown): boolean;
}
