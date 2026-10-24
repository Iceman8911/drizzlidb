type RecursiveArray = ReadonlyArray<RecursiveArray>;
/** There is no max / largest key in indexedDB, since arrays can be arbitrarily nested.
 *
 * So this is just a compromise to create an unrealistically deeply nested array that would sort higher than 99.99% for usecases.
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
})(50);
export type MAX_QUERY_RANGE_KEY = typeof MAX_QUERY_RANGE_KEY;

export const MIN_QUERY_RANGE_KEY = -Infinity;
export type MIN_QUERY_RANGE_KEY = typeof MIN_QUERY_RANGE_KEY;
