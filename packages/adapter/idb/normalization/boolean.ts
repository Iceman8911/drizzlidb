// Sadly, booleans are not directly indexable in idb. So we'll handle that with these helpers

type IndexableBoolean = 0 | 1;

export const getIndexableFromBoolean = (bool: boolean): IndexableBoolean =>
	bool ? 1 : 0;

// UNUSED
// export const getBooleanFromIndexable = (indexable: IndexableBoolean): boolean =>
// 	!!indexable;
