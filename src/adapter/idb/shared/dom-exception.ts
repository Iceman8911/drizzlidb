import { MinimalEnumBuilder } from "better-ts-enum/minimal-enum";

/**
 * DOMException names commonly thrown by IndexedDB (IDB) operations.
 * Based on IndexedDB spec + browser implementations.
 */
export const IdbDomExceptionEnum = MinimalEnumBuilder.new({
	valueType: "key",
})
	.$("AbortError")
	.$("ConstraintError")
	.$("QuotaExceededError")
	.$("UnknownError")
	.$("VersionError")
	.$("NotFoundError")
	.$("InvalidStateError")
	.$("ReadOnlyError")
	.$("TransactionInactiveError")
	.$("DataError")
	.$("DataCloneError")
	.$("InvalidAccessError")
	.build();
export type IdbDomExceptionEnum = typeof IdbDomExceptionEnum.$.infer.values;

export type DOMExceptionStrict = DOMException & { name: IdbDomExceptionEnum };

/** Casts the native dom exception to have strictly typed names */
export const normalizeDomException = (e: DOMException): DOMExceptionStrict =>
	e as DOMExceptionStrict;
export const stopEventBubbling = (e: Event) => {
	e.preventDefault();
	e.stopPropagation();
};
