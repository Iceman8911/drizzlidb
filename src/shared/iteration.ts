type _Iterable = Iterable<unknown>;
type Iterables = ReadonlyArray<_Iterable>;

type ExtractIteratedType<TIterables extends Iterables> =
	TIterables[number] extends Iterable<infer RIteratedType>
		? RIteratedType
		: never;

/** Chains iterables in argument order.
 *
 * Useful when you don't wanna waste work spread the iterables into arrays, just to iterate them conveniently
 */
export function* chainIterables<TIterables extends Iterables>(
	...iterables: TIterables
): Generator<ExtractIteratedType<TIterables>> {
	for (const iterable of iterables) {
		for (const x of iterable) {
			yield x as never;
		}
	}
}

export function* mapIterable<TIterable extends _Iterable, TMappedType>(
	iterable: TIterable,
	mapper: (val: ExtractIteratedType<[TIterable]>) => TMappedType,
): Generator<TMappedType> {
	for (const x of iterable) {
		yield mapper(x as never);
	}
}

export function* filterIterable<
	TIterable extends _Iterable,
	TIterType = ExtractIteratedType<[TIterable]>,
>(
	iterable: TIterable,
	filter: (val: TIterType) => boolean,
): Generator<TIterType> {
	for (const x of iterable) {
		if (filter(x as never)) yield x as never;
	}
}
