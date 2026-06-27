import { ColumnTypeEnum } from "@repo/shared/column";
import { RESERVED_ROW_METADATA_IDENTIFIER } from "../../shared";

export const COLUMN_TYPES_WHOSE_INDEXES_SHOULD_BE_REDIRECTED = new Set<string>([
	ColumnTypeEnum.Bigint,
	ColumnTypeEnum.Boolean,
]);

export const KEY_PATH_REDIRECT_PREFIX = `${RESERVED_ROW_METADATA_IDENTIFIER}.idx.`;
