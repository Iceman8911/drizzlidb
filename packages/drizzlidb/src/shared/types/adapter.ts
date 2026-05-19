/* eslint-disable @typescript-eslint/no-explicit-any */

import type { IdbType } from "./idb";

/**
 * Unified storage adapter abstraction.
 *
 */
export interface Adapter {
	readonly capabilities: Adapter.Capabilities;

	/**
	 * Close active connection.
	 */
	close(): Promise<void>;

	/**
	 * Destroy database (if supported).
	 */
	destroy?(): Promise<void>;
	readonly name: string;

	readonly schema: Adapter.Schema;

	/**
	 * Access a table outside a transaction scope.
	 *
	 * May implicitly create a read-only transaction depending on backend.
	 */
	table<T = unknown>(name: string): Adapter.Table<T>;

	/**
	 * Execute a transactional block across multiple tables.
	 *
	 * - commit on resolve
	 * - rollback on throw
	 */
	transaction<T>(
		tables: readonly string[],
		mode: Adapter.TransactionMode,
		fn: (tx: Adapter.Transaction) => Promise<T>,
	): Promise<T>;
	readonly version: number;
}

/**
 * All type-level APIs exposed through Adapter namespace.
 */
export namespace Adapter {
	/**
	 * Key type compatible with IndexedDB structured clone keys.
	 */
	export type Key = IdbType.DirectlyIndexable;

	export type TransactionMode = "readonly" | "readwrite";

	export type ScanDirection = "forward" | "reverse";

	/**
	 * Range filter used for index and table scans.
	 */
	export type KeyRange = {
		gt?: Key;
		gte?: Key;
		lt?: Key;
		lte?: Key;
	};

	/**
	 * Capability flags describing backend limitations.
	 */
	export interface Capabilities {
		readonly autoIncrement: boolean;
		readonly compoundIndexes: boolean;

		readonly compoundKeys: boolean;

		readonly indexes: boolean;
		readonly multiTableTransactions: boolean;

		readonly rangeScans: boolean;
		readonly reverseScans: boolean;

		readonly schema: boolean;

		readonly streaming: boolean;
		readonly transactions: boolean;
		readonly uniqueIndexes: boolean;

		readonly versioning: boolean;
	}

	/**
	 * Scan configuration for streaming queries.
	 */
	export interface ScanOptions {
		readonly direction?: ScanDirection;

		readonly keysOnly?: boolean;

		readonly limit?: number;

		readonly offset?: number;

		readonly range?: KeyRange;

		readonly valuesOnly?: boolean;
	}

	/**
	 * Record emitted during scans.
	 */
	export interface Record<T = unknown> {
		readonly key: Key;
		readonly primaryKey?: Key;
		readonly value?: T;
	}

	/**
	 * Table abstraction (primary storage unit).
	 */
	export interface Table<T = unknown> {
		add?(value: T, key?: Key): Promise<Key>;

		clear(): Promise<void>;

		count(range?: KeyRange): Promise<number>;

		delete(key: Key): Promise<boolean>;
		deleteMany?(keys: Iterable<Key>): Promise<void>;

		get(key: Key): Promise<T | undefined>;

		getAll?(options?: ScanOptions): Promise<T[]>;
		getAllKeys?(options?: ScanOptions): Promise<Key[]>;
		getMany?(keys: readonly Key[]): Promise<(T | undefined)[]>;

		has?(key: Key): Promise<boolean>;

		index<TIndex = T>(name: string): Adapter.Index<TIndex>;
		readonly name: string;

		put(value: T, key?: Key): Promise<Key>;

		putMany?(entries: Iterable<{ key?: Key; value: T }>): Promise<void>;

		scan(options?: ScanOptions): AsyncIterable<Record<T>>;
	}

	/**
	 * Secondary index abstraction.
	 */
	export interface Index<T = unknown> {
		count(range?: KeyRange): Promise<number>;

		get(key: Key): Promise<T | undefined>;

		getAll?(options?: ScanOptions): Promise<T[]>;
		getAllKeys?(options?: ScanOptions): Promise<Key[]>;
		readonly name: string;

		scan(options?: ScanOptions): AsyncIterable<Record<T>>;
	}

	/**
	 * Transaction context.
	 */
	export interface Transaction {
		abort(reason?: unknown): Promise<never>;
		readonly mode: TransactionMode;

		table<T = unknown>(name: string): Table<T>;
	}

	/**
	 * Schema management layer.
	 */
	export interface Schema {
		createIndex(
			table: string,
			name: string,
			keyPath: string | readonly string[],
			options?: {
				unique?: boolean;
				multiEntry?: boolean;
			},
		): Promise<void>;
		createTable(
			name: string,
			options?: {
				keyPath?: string | readonly string[];
				autoIncrement?: boolean;
			},
		): Promise<void>;

		deleteIndex(table: string, name: string): Promise<void>;

		deleteTable(name: string): Promise<void>;

		listIndexes(table: string): Promise<readonly string[]>;

		listTables(): Promise<readonly string[]>;
	}

	/**
	 * Factory interface for opening database instances.
	 *
	 * Versioning + upgrade lifecycle belongs here to match IndexedDB semantics.
	 */
	export interface Driver {
		delete?(name: string): Promise<void>;

		list?(): Promise<readonly string[]>;
		open(
			name: string,
			options?: {
				version?: number;

				upgrade?: (
					db: Adapter,
					oldVersion: number,
					newVersion: number,
				) => Promise<void> | void;
			},
		): Promise<Adapter>;
	}
}
