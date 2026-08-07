import type { Column } from "../base";
import type { ColumnWithKeyPath } from "./keypath";

/** Either a column or an object containing a column and it's keypath and data type at the keypath  */
export type ColumnLike = Column | ColumnWithKeyPath;
