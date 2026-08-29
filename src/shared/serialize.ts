import { Column } from "@/column/base";
import { LIBRARY_NAME } from "./constants";
import { getValueTypeName, isArray } from "./util";

/**
 * Generates a stable identifier for a function without relying on
 * Function.prototype.toString(), which is unstable across minification,
 * transpilation, and bundling.
 *
 * This is intentionally conservative and only includes metadata that is
 * expected to remain stable unless the function's observable semantics
 * intentionally change.
 */
export const getStableFunctionString = (
	// biome-ignore lint/complexity/noBannedTypes: <good enough>
	fn: Function,
): string => `function:[argCount:[${fn.length}]]`;

/** Since circular references are only stored after the children are resolved, stuff like obj = {}; obj.self = obj, need to blocked early */
const CIRCULAR_SELF_ID = `__${LIBRARY_NAME}_circular_self_id`;

type StableIdCyclesCache = WeakMap<object, string>;

/** Stores a "dummy" circular reference blocker string that'll be overrided by the right id string under most cases, while also prevents dumb self reference loops */
const blockSelfReferenceCycle = (
	arg: unknown,
	cyclesCache: StableIdCyclesCache,
): void => {
	if (arg && typeof arg === "object") cyclesCache.set(arg, CIRCULAR_SELF_ID);
};

/** Registers the object's resolved id, marking it as fully processed for later references */
const storeReferenceIfApplicable = (
	arg: unknown,
	cyclesCache: StableIdCyclesCache,
	str: string,
): string => {
	if (arg && typeof arg === "object") cyclesCache.set(arg, str);

	return str;
};

const stringifyStable = (
	arg: unknown,
	cyclesCache: StableIdCyclesCache,
): string => {
	if (arg == null) return `${arg}`;

	switch (typeof arg) {
		case "string":
		case "number":
		case "bigint":
		case "boolean":
		case "symbol":
			return `${typeof arg}:[${String(arg)}]`;
		case "function":
			return getStableFunctionString(arg);
	}

	if (typeof arg === "object") {
		const reference = cyclesCache.get(arg);

		if (reference != null) return reference;
	}

	if (arg instanceof RegExp) return `regex:[${arg.source},${arg.flags}]`;

	if (arg instanceof Date) return `date:[${arg.getTime()}]`;

	if (arg instanceof ArrayBuffer) {
		const bytes = new Uint8Array(arg);
		return `buffer:[length:[${bytes.length}],bytes:[${bytes}]]`;
	}

	if (arg instanceof DataView)
		return `dataview:[length:[${arg.byteLength}],offset:[${arg.byteOffset}]]`;

	// Typed Arrays are implictly `.join()`'d when coerced to strings
	if (ArrayBuffer.isView(arg)) {
		return `typedArray:[type:[${getValueTypeName(arg)}],value:[${arg}]]`;
	}

	if (isArray(arg)) {
		blockSelfReferenceCycle(arg, cyclesCache);

		const ids: string[] = [];

		for (let i = 0; i < arg.length; i++) {
			if (i in arg) ids.push(stringifyStable(arg[i], cyclesCache));
			else ids.push("<hole>");
		}

		return storeReferenceIfApplicable(
			arg,
			cyclesCache,
			`array:[${ids.join()}]`,
		);
	}

	if (arg instanceof Set) {
		blockSelfReferenceCycle(arg, cyclesCache);

		const elementIds: string[] = [];

		for (const element of arg) {
			elementIds.push(stringifyStable(element, cyclesCache));
		}

		return storeReferenceIfApplicable(
			arg,
			cyclesCache,
			`set:[${elementIds.join()}]`,
		);
	}

	if (arg instanceof Map) {
		blockSelfReferenceCycle(arg, cyclesCache);

		const entryIds: string[] = [];

		for (const [key, val] of arg) {
			entryIds.push(
				`${stringifyStable(key, cyclesCache)}=>${stringifyStable(
					val,
					cyclesCache,
				)}`,
			);
		}

		return storeReferenceIfApplicable(
			arg,
			cyclesCache,
			`map:[${entryIds.join()}]`,
		);
	}

	// Library-specific stuff cus why not?
	if (arg instanceof Column) {
		// consider explictly mapping the properties of the config object, since renaming them will break existing deployments if migration verification is enabled
		const { "~cfg": config, "~type": type, name, table } = arg;

		return `column:[name:[${name}],table:[${table}],type:[${type}],config:[${stringifyStable(
			config,
			cyclesCache,
		)}]]`;
	}

	/** Fallback for basically any other object. Keys are sorted for deterministic ordering */
	if (typeof arg === "object") {
		blockSelfReferenceCycle(arg, cyclesCache);

		const recordLike = arg as Record<string | symbol, unknown>;

		const rawKeys: (string | symbol)[] = [];

		for (const key in recordLike) {
			rawKeys.push(key);
		}
		for (const symbol of Object.getOwnPropertySymbols(recordLike)) {
			rawKeys.push(symbol);
		}

		rawKeys.sort((_left, _right) => {
			const left = stringifyStable(_left, cyclesCache),
				right = stringifyStable(_right, cyclesCache);

			return left < right ? -1 : left > right ? 1 : 0;
		});

		const entryIds: string[] = [];

		for (const key of rawKeys) {
			const val = recordLike[key];

			entryIds.push(
				`${stringifyStable(key, cyclesCache)}=>${stringifyStable(
					val,
					cyclesCache,
				)}`,
			);
		}

		return storeReferenceIfApplicable(
			arg,
			cyclesCache,
			`object:[${entryIds.join()}]`,
		);
	}

	return JSON.stringify(arg);
};

/**
 * Stringifies values into a deterministic identifier. The result is not
 * intended to be deserialized.
 *
 * Object keys are sorted to produce deterministic output. Arrays, Maps,
 * and Sets preserve their iteration order because it is observable in
 * JavaScript.
 */
export const getStableStringId = (arg: unknown): string =>
	stringifyStable(arg, new WeakMap());
