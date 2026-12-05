type RecursiveArray = ReadonlyArray<RecursiveArray>;

/**
 * There is no max / largest key in indexedDB, since arrays can be arbitrarily nested. This is just a compromise that should cover all realistic usecases for indexed arrays.
 *
 * 6 should cover every realistic use case (I think 4/5 is the bare minimum, but no less than that)
 */
export const MAX_QUERY_RANGE_KEY: RecursiveArray = ((depth: number) => {
	type RecursiveArray = RecursiveArray[];

	const arr: RecursiveArray[] = [];

	let i = 0;
	let arrAtDepth = arr;
	while (i < depth) {
		arrAtDepth[0] = [];
		arrAtDepth = arrAtDepth[0];
		i++;
	}

	return arr;
})(6);
export type MAX_QUERY_RANGE_KEY = typeof MAX_QUERY_RANGE_KEY;

export const MIN_QUERY_RANGE_KEY = -Infinity;
export type MIN_QUERY_RANGE_KEY = typeof MIN_QUERY_RANGE_KEY;
