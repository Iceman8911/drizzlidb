import type { AdapterCompatibleValue } from "@repo/adapter/shared";

/** For columns that should convert the data they store during writes or reads */
export interface ColumnCodec<
	TFrom = unknown,
	TTo extends AdapterCompatibleValue = AdapterCompatibleValue,
> {
	/** Converts the persisted db value back into the userland value. */
	from(val: TTo): TFrom;

	/** Converts the userland value to an indexable one for persistence in the db. */
	to(val: TFrom): TTo;
}
