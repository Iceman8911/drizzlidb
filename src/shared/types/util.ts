/** biome-ignore-all lint/suspicious/noExplicitAny: <generics> */
/** biome-ignore-all lint/complexity/noBannedTypes: <generics> */

import type { IsNever, Join, UnionToTuple } from "type-fest";

export type PromisfyMethodReturnType<TObj extends Record<string, unknown>> = {
	[K in keyof TObj]: TObj[K] extends (...args: unknown[]) => unknown
		? Promise<ReturnType<TObj[K]>>
		: TObj[K];
};

export type Satisfies<TNarrow extends TWide, TWide> = TNarrow;

export type MakePatch<
	TPatch extends DeepPartial<TObj>,
	TObj extends object,
> = TPatch;

export type Not<T extends boolean> = [T] extends [true] ? false : true;

/** Lightweight deep partial that only works well with plain objects. */
export type DeepPartial<T extends object> = {
	[K in keyof T]?: T[K] extends object ? DeepPartial<T[K]> : T[K];
};

export type GenericObject = Record<string, unknown>;

export type Patch<TState, TPatch> = Omit<TState, keyof TPatch> & TPatch;

export type AtLeastOne<T> = readonly [T, ...T[]];

export type AtLeastTwo<T> = readonly [T, T, ...T[]];

/** Like Array.join() but works on arbitaray supported type unions */
export type JoinUnion<
	TUnion extends string | number | symbol,
	TDelimiter extends string = ", ",
> = Join<
	UnionToTuple<TUnion> extends (string | number)[] ? UnionToTuple<TUnion> : [],
	TDelimiter
>;

export type HasOverlap<A, B> =
	IsNever<Extract<A, B>> extends false ? true : false;
