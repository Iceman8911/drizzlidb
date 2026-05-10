/** biome-ignore-all lint/suspicious/noExplicitAny: <generics> */
/** biome-ignore-all lint/complexity/noBannedTypes: <generics> */

export type PromisfyMethodReturnType<TObj extends Record<string, unknown>> = {
	[K in keyof TObj]: TObj[K] extends (...args: unknown[]) => unknown
		? Promise<ReturnType<TObj[K]>>
		: TObj[K];
};

export type Satisfies<TNarrow extends TWide, TWide> = TNarrow;

export type Not<T extends boolean> = [T] extends [true] ? false : true;
