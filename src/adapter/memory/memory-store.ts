import type {
	StorageKeyPath,
	StorageKeyRange,
	StorageScanDirection,
	StorageTableRow,
} from "../base/base";
import { compareAdapterKeys } from "../shared/comparison";
import type { AdapterValidKey } from "../shared/types/adapter";
import {
	getIdFromAdapterKey,
	getValueAtKeyPathInObject,
	isValidAdapterKey,
} from "../shared/util";

export interface StoreRowEntry {
	key: AdapterValidKey;
	row: StorageTableRow;
}

interface StoreIndexDef {
	entries: Map<string, Set<string>>;
	keyPath: StorageKeyPath;
	multiEntry: boolean;
	name: string;
	unique: boolean;
}

interface StoreTableDef {
	autoIncrement: boolean;
	indexes: Map<string, StoreIndexDef>;
	keyPath: StorageKeyPath;
	name: string;
	nextAutoId: number;
	rows: Map<string, StoreRowEntry>;
	/** Sorted array of primary-key-ids for ordered iteration. */
	sortedKeys: string[];
}

/**
 * Internal data store backing the in-memory adapter.
 *
 * NOT exported from the adapter module — consumed only by
 * MemoryStorageTable, MemoryStorageIndex et al.
 */
export class MemoryStore {
	version: number;
	#tables = new Map<string, StoreTableDef>();

	constructor(version = 1) {
		this.version = version;
	}

	// ═══════════════════════════════════════════════════════════════
	//  Table CRUD
	// ═══════════════════════════════════════════════════════════════

	createTable(
		name: string,
		keyPath: StorageKeyPath,
		autoIncrement: boolean,
	): void {
		if (this.#tables.has(name)) return;
		this.#tables.set(name, {
			autoIncrement,
			indexes: new Map(),
			keyPath,
			name,
			nextAutoId: 1,
			rows: new Map(),
			sortedKeys: [],
		});
	}

	deleteTable(name: string): void {
		this.#tables.delete(name);
	}

	hasTable(name: string): boolean {
		return this.#tables.has(name);
	}

	listTables(): string[] {
		return [...this.#tables.keys()];
	}

	// ═══════════════════════════════════════════════════════════════
	// Index CRUD
	// ═══════════════════════════════════════════════════════════════

	createIndex(
		tableName: string,
		def: {
			keyPath: StorageKeyPath;
			multiEntry?: boolean;
			name: string;
			unique?: boolean;
		},
	): void {
		const table = this.#tables.get(tableName);
		if (!table || table.indexes.has(def.name)) return;

		table.indexes.set(def.name, {
			entries: new Map(),
			keyPath: def.keyPath,
			multiEntry: !!def.multiEntry,
			name: def.name,
			unique: !!def.unique,
		});

		// Populate the new index with existing rows.
		for (const [, entry] of table.rows) {
			this.#reindexRow(table, entry.key, entry.row);
		}
	}

	deleteIndex(tableName: string, indexName: string): void {
		this.#tables.get(tableName)?.indexes.delete(indexName);
	}

	hasIndex(tableName: string, indexName: string): boolean {
		return !!this.#tables.get(tableName)?.indexes.has(indexName);
	}

	listIndexes(tableName: string): string[] {
		return [...(this.#tables.get(tableName)?.indexes.keys() ?? [])];
	}

	getIndexDef(tableName: string, indexName: string): StoreIndexDef | undefined {
		return this.#tables.get(tableName)?.indexes.get(indexName);
	}

	// ═══════════════════════════════════════════════════════════════
	// Row CRUD
	// ═══════════════════════════════════════════════════════════════

	/**
	 * Extract the primary key from a row.
	 * - If `explicitKey` is provided, return it.
	 * - Otherwise, extract from the table's `keyPath`.
	 * - If autoIncrement applies and no key was found, use `nextAutoId`.
	 */
	extractPrimaryKey(
		tableName: string,
		row: StorageTableRow,
		explicitKey?: AdapterValidKey,
	): AdapterValidKey {
		const table = this.#requireTable(tableName);

		// Reject explicit keys on in-line key stores (matching IndexedDB behavior).
		if (explicitKey !== undefined && table.keyPath.length > 0) {
			throw new Error(
				`Cannot provide an explicit key for table "${tableName}" which has an in-line key path`,
			);
		}

		let key: AdapterValidKey | undefined;

		if (explicitKey !== undefined) {
			key = explicitKey;
		} else if (table.keyPath.length === 1) {
			const raw = getValueAtKeyPathInObject(row, table.keyPath[0]);
			if (raw !== undefined) key = raw as AdapterValidKey;
		} else {
			const parts: AdapterValidKey[] = [];
			for (const path of table.keyPath) {
				const val = getValueAtKeyPathInObject(row, path);
				if (val === undefined) break;
				parts.push(val as AdapterValidKey);
			}
			if (parts.length === table.keyPath.length) {
				key = parts as unknown as AdapterValidKey;
			}
		}

		if (key !== undefined) {
			// Ensure autoIncrement counter stays ahead of explicit keys.
			if (table.autoIncrement && typeof key === "number") {
				if (key >= table.nextAutoId) {
					table.nextAutoId = key + 1;
				}
			}
			return key;
		}

		if (table.autoIncrement) {
			return table.nextAutoId++ as unknown as AdapterValidKey;
		}

		throw new Error(`No primary key found for row in table "${tableName}"`);
	}

	/** Insert only if key does not exist. Returns primary key. */
	addRow(
		tableName: string,
		row: StorageTableRow,
		explicitKey?: AdapterValidKey,
	): AdapterValidKey {
		const table = this.#requireTable(tableName);
		const key = this.extractPrimaryKey(tableName, row, explicitKey);
		const keyId = getIdFromAdapterKey(key);

		if (table.rows.has(keyId)) {
			throw new Error(`Duplicate primary key in table "${tableName}"`);
		}

		this.#insertRowInternal(table, key, row);
		return key;
	}

	/** Upsert. Returns primary key. */
	putRow(
		tableName: string,
		row: StorageTableRow,
		explicitKey?: AdapterValidKey,
	): AdapterValidKey {
		const table = this.#requireTable(tableName);
		const key = this.extractPrimaryKey(tableName, row, explicitKey);
		const keyId = getIdFromAdapterKey(key);

		// Remove old index entries if replacing
		const old = table.rows.get(keyId);
		if (old) {
			this.#removeIndexEntries(table, keyId, old.row);
		}

		this.#insertRowInternal(table, key, row);
		return key;
	}

	deleteRow(tableName: string, key: AdapterValidKey): void {
		if (!isValidAdapterKey(key)) {
			throw new Error(`Invalid key for table "${tableName}"`);
		}

		const table = this.#tables.get(tableName);
		if (!table) return;

		const keyId = getIdFromAdapterKey(key);
		const entry = table.rows.get(keyId);
		if (!entry) return;

		this.#removeIndexEntries(table, keyId, entry.row);
		table.rows.delete(keyId);
		const idx = table.sortedKeys.indexOf(keyId);
		if (idx !== -1) table.sortedKeys.splice(idx, 1);
	}

	clearTable(tableName: string): void {
		const table = this.#tables.get(tableName);
		if (!table) return;

		for (const [, idx] of table.indexes) {
			idx.entries.clear();
		}
		table.rows.clear();
		table.sortedKeys = [];
	}

	getRow(tableName: string, key: AdapterValidKey): StorageTableRow | undefined {
		return this.#tables.get(tableName)?.rows.get(getIdFromAdapterKey(key))?.row;
	}

	/** Returns the full row entry (key + row) for a given key ID. Used by storage-table for scan/getAll. */
	getRowEntry(tableName: string, keyId: string): StoreRowEntry | undefined {
		return this.#tables.get(tableName)?.rows.get(keyId);
	}

	countRows(tableName: string, range?: StorageKeyRange): number {
		return this.#getMatchingKeyIds(tableName, range).length;
	}

	hasRow(tableName: string, key: AdapterValidKey): boolean {
		return !!this.#tables.get(tableName)?.rows.has(getIdFromAdapterKey(key));
	}

	deleteRange(tableName: string, range?: StorageKeyRange): void {
		const table = this.#tables.get(tableName);
		if (!table) return;

		// Without any range, clear everything
		if (
			!range ||
			(range.gt === undefined &&
				range.lt === undefined &&
				range.only === undefined)
		) {
			this.clearTable(tableName);

			return;
		}

		const ids = this.#getMatchingKeyIds(tableName, range);
		for (const keyId of ids) {
			const entry = table.rows.get(keyId);
			if (entry) {
				this.#removeIndexEntries(table, keyId, entry.row);
				table.rows.delete(keyId);
			}
		}
		// Remove from sortedKeys
		table.sortedKeys = table.sortedKeys.filter((kId) => !ids.includes(kId));
	}

	// ═══════════════════════════════════════════════════════════════
	//  Query helpers
	// ═══════════════════════════════════════════════════════════════

	/** Returns sorted array of primary-key-ids matching the range. */
	getMatchingKeyIds(
		tableName: string,
		range?: StorageKeyRange,
		direction: StorageScanDirection = "next",
	): string[] {
		return this.#getMatchingKeyIds(tableName, range, direction);
	}

	/**
	 * Returns all rows matching an index range.
	 * Each entry includes the index key, primary key, primary key ID, and the row itself.
	 * Results are sorted by index key, then by primary key.
	 */
	getMatchingIndexEntries(
		tableName: string,
		indexName: string,
		range?: StorageKeyRange,
		direction: StorageScanDirection = "next",
		unique = false,
	): Array<{
		indexKey: AdapterValidKey;
		primaryKey: AdapterValidKey;
		primaryKeyId: string;
		row: StorageTableRow;
	}> {
		const table = this.#tables.get(tableName);
		if (!table) return [];

		const idx = table.indexes.get(indexName);
		if (!idx) return [];

		const result: Array<{
			indexKey: AdapterValidKey;
			primaryKey: AdapterValidKey;
			primaryKeyId: string;
			row: StorageTableRow;
		}> = [];

		for (const [indexKeyId, pkSet] of idx.entries) {
			for (const pkId of pkSet) {
				const pkEntry = table.rows.get(pkId);
				if (!pkEntry) continue;

				// Reconstruct the original index key from the row
				const idxValues = this.#extractIndexValues(pkEntry.row, idx.keyPath);
				for (const iv of idxValues) {
					if (iv === undefined || iv === null) continue;
					if (getIdFromAdapterKey(iv) === indexKeyId) {
						result.push({
							indexKey: iv,
							primaryKey: pkEntry.key,
							primaryKeyId: pkId,
							row: pkEntry.row,
						});
						break;
					}
				}
			}
		}

		// Apply range filter
		let filtered = result;
		if (range) {
			filtered = result.filter(({ indexKey }) =>
				this.#keyInRange(indexKey, range),
			);
		}

		// Sort: by index key, then by primary key
		filtered.sort((a, b) => {
			const ck = compareAdapterKeys(a.indexKey, b.indexKey);
			if (ck !== 0) return ck;
			return compareAdapterKeys(a.primaryKey, b.primaryKey);
		});

		if (direction === "prev") {
			filtered.reverse();
		}

		// When unique is requested, keep only the first record for each
		// distinct index key (matching the IDB `nextunique`/`prevunique` semantics).
		if (unique) {
			const seen = new Set<AdapterValidKey>();
			filtered = filtered.filter((entry) => {
				const keyId = getIdFromAdapterKey(entry.indexKey);
				if (seen.has(keyId)) return false;
				seen.add(keyId);
				return true;
			});
		}

		return filtered;
	}

	// ═══════════════════════════════════════════════════════════════
	// Snapshot support (for transaction rollback)
	// ═══════════════════════════════════════════════════════════════

	clone(): MemoryStore {
		const store = new MemoryStore(this.version);
		store.#tables = structuredClone(this.#tables);
		return store;
	}

	restoreFrom(source: MemoryStore): void {
		this.version = source.version;
		this.#tables = structuredClone(source.#tables);
	}

	// ═══════════════════════════════════════════════════════════════
	//  Private helpers
	// ═══════════════════════════════════════════════════════════════

	#requireTable(name: string): StoreTableDef {
		const table = this.#tables.get(name);
		if (!table) throw new Error(`Table "${name}" not found`);
		return table;
	}

	#insertRowInternal(
		table: StoreTableDef,
		key: AdapterValidKey,
		row: StorageTableRow,
	): void {
		const keyId = getIdFromAdapterKey(key);

		// Merge the key into the row for in-line key stores so that
		// read-back (e.g. get()) returns the full record.
		if (table.keyPath.length === 1) {
			(row as Record<string, unknown>)[table.keyPath[0] as string] = key;
		} else if (table.keyPath.length > 1 && Array.isArray(key)) {
			const paths = table.keyPath;
			const keyArr = key;
			for (let i = 0; i < paths.length; i++) {
				(row as Record<string, unknown>)[paths[i] as string] = keyArr[i];
			}
		}

		// Maintain sortedKeys
		if (!table.rows.has(keyId)) {
			table.sortedKeys.push(keyId);
		}

		table.rows.set(keyId, { key, row });
		this.#reindexRow(table, key, row);
	}

	#reindexRow(
		table: StoreTableDef,
		key: AdapterValidKey,
		row: StorageTableRow,
	): void {
		const keyId = getIdFromAdapterKey(key);

		for (const [, idx] of table.indexes) {
			const values = this.#extractIndexValues(row, idx.keyPath);
			for (const v of values) {
				if (v === undefined || v === null) continue;
				const idxId = getIdFromAdapterKey(v);

				let pkSet = idx.entries.get(idxId);
				if (!pkSet) {
					pkSet = new Set();
					idx.entries.set(idxId, pkSet);
				}

				if (idx.unique && pkSet.size > 0 && !pkSet.has(keyId)) {
					throw new Error(`Unique constraint violation on index "${idx.name}"`);
				}

				pkSet.add(keyId);
			}
		}
	}

	#removeIndexEntries(
		table: StoreTableDef,
		pkId: string,
		row: StorageTableRow,
	): void {
		for (const [, idx] of table.indexes) {
			const values = this.#extractIndexValues(row, idx.keyPath);
			for (const v of values) {
				if (v == null) continue;
				idx.entries.get(getIdFromAdapterKey(v))?.delete(pkId);
			}
		}
	}

	/**
	 * Extract zero or more index-key values from a row for a given keyPath.
	 * Handles:
	 * - Simple key paths: returns a single-element array.
	 * - Composite key paths: concatenates all parts into one array key.
	 * - Arrays (for multiEntry): expands each element into its own entry.
	 * Null/undefined values are always excluded (sparse indices).
	 */
	#extractIndexValues(
		row: Record<string, unknown>,
		keyPath: StorageKeyPath,
	): (AdapterValidKey | undefined)[] {
		// Composite key: concatenate all path values into a single array key
		if (keyPath.length > 1) {
			const parts: AdapterValidKey[] = [];
			for (const path of keyPath) {
				const v = getValueAtKeyPathInObject(row, path);
				if (v === undefined || v === null) return [];
				parts.push(v as AdapterValidKey);
			}
			if (parts.length === keyPath.length) {
				return [parts as unknown as AdapterValidKey];
			}
			return [];
		}

		const singleKeyPath = keyPath[0];
		if (singleKeyPath === undefined) return [];

		const raw = getValueAtKeyPathInObject(row, singleKeyPath);
		if (raw === undefined || raw === null) return [];

		// For arrays: treat each element as a separate index entry
		if (Array.isArray(raw)) {
			return raw as (AdapterValidKey | undefined)[];
		}

		return [raw as AdapterValidKey];
	}

	#getMatchingKeyIds(
		tableName: string,
		range?: StorageKeyRange,
		direction: StorageScanDirection = "next",
	): string[] {
		const table = this.#tables.get(tableName);
		if (!table) return [];

		this.#sortSortedKeys(table);

		let keyIds: string[];
		if (range) {
			keyIds = table.sortedKeys.filter((kId) => {
				const entry = table.rows.get(kId);
				if (!entry) return false;
				return this.#keyInRange(entry.key, range);
			});
		} else {
			keyIds = [...table.sortedKeys];
		}

		if (direction === "prev") keyIds.reverse();
		return keyIds;
	}

	/**
	 * Check whether a key falls within the given StorageKeyRange.
	 * Handles bounds with both inclusive/exclusive semantics, and `only`.
	 */
	#keyInRange(key: AdapterValidKey, range: StorageKeyRange): boolean {
		if (range.only !== undefined) {
			return compareAdapterKeys(key, range.only) === 0;
		}

		if (range.gt) {
			const cmp = compareAdapterKeys(key, range.gt.key);
			const passes = range.gt.open ? cmp > 0 : cmp >= 0;
			if (!passes) return false;
		}

		if (range.lt) {
			const cmp = compareAdapterKeys(key, range.lt.key);
			const passes = range.lt.open ? cmp < 0 : cmp <= 0;
			if (!passes) return false;
		}

		return true;
	}

	/** Sort sortedKeys using compareAdapterKeys. */
	#sortSortedKeys(table: StoreTableDef): void {
		table.sortedKeys.sort((a, b) => {
			const ka = table.rows.get(a)?.key;
			const kb = table.rows.get(b)?.key;
			if (!ka || !kb) return 0;
			return compareAdapterKeys(ka, kb);
		});
	}
}
