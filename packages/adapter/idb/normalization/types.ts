import { RESERVED_ROW_METADATA_IDENTIFIER } from "../../shared";
import type { GenericObject } from "../../shared/types/util";

export interface RowMetadata {
	/** Normalized copies of data types not directly supported by idb.  */
	idx: GenericObject;
}

export interface RowWithMetadata {
	[k: string]: unknown;

	[RESERVED_ROW_METADATA_IDENTIFIER]: RowMetadata;
}
