import { isArray } from "@/shared/util";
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
	key_: AdapterValidKey;
	row_: StorageTableRow;
}

interface StoreIndexDef {
	entries_: Map<string, Set<string>>;
	keyPath_: StorageKeyPath;
	multiEntry_: boolean;
	name_: string;
	unique_: boolean;
}

interface StoreTableDef {
	autoIncrement_: boolean;
	indexes_: Map<string, StoreIndexDef>;
	keyPath_: StorageKeyPath;
	name_: string;
	nextAutoId_: number;
	rows_: Map<string, StoreRowEntry>;
	/** Sorted array of primary-key-ids for ordered iteration. */
	sortedKeys_: string[];
}

/**
 * Internal data store backing the in-memory adapter.
 *
 * NOT exported from the adapter module — consumed only by
 * MemoryStorageTable, MemoryStorageIndex et al.
 */
export class MemoryStore {
	version_: number;
	private tables_ = new Map<string, StoreTableDef>();
	constructor(version = 1) {
		this.version_ = version;
	}

	// ═══════════════════════════════════════════════════════════════
	//  Table CRUD
	// ═══════════════════════════════════════════════════════════════

	createTable(
		name_: string,
		keyPath_: StorageKeyPath,
		autoIncrement_: boolean,
	): void {
		if (this.tables_.has(name_)) return;
		this.tables_.set(name_, {
			autoIncrement_,
			indexes_: new Map(),
			keyPath_,
			name_,
			nextAutoId_: 1,
			rows_: new Map(),
			sortedKeys_: [],
		});
	}

	deleteTable(name: string): void {
		this.tables_.delete(name);
	}

	hasTable(name: string): boolean {
		return this.tables_.has(name);
	}

	listTables(): string[] {
		return [...this.tables_.keys()];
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
		const table = this.tables_.get(tableName);
		if (!table || table.indexes_.has(def.name)) return;

		table.indexes_.set(def.name, {
			entries_: new Map(),
			keyPath_: def.keyPath,
			multiEntry_: !!def.multiEntry,
			name_: def.name,
			unique_: !!def.unique,
		});

		// Populate the new index with existing rows.
		for (const [, entry] of table.rows_) {
			this.reindexRow_(table, entry.key_, entry.row_);
		}
	}

	deleteIndex(tableName: string, indexName: string): void {
		this.tables_.get(tableName)?.indexes_.delete(indexName);
	}

	hasIndex(tableName: string, indexName: string): boolean {
		return !!this.tables_.get(tableName)?.indexes_.has(indexName);
	}

	listIndexes(tableName: string): string[] {
		return [...(this.tables_.get(tableName)?.indexes_.keys() ?? [])];
	}

	getIndexDef(tableName: string, indexName: string): StoreIndexDef | undefined {
		return this.tables_.get(tableName)?.indexes_.get(indexName);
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
		const table = this.requireTable_(tableName);

		// Reject explicit keys on in-line key stores (matching IndexedDB behavior).
		if (explicitKey !== undefined && table.keyPath_.length > 0) {
			throw new Error(
				`Cannot provide an explicit key for table "${tableName}" which has an in-line key path`,
			);
		}

		let key: AdapterValidKey | undefined;

		if (explicitKey !== undefined) {
			key = explicitKey;
		} else if (table.keyPath_.length === 1) {
			const raw = getValueAtKeyPathInObject(row, table.keyPath_[0]);
			if (raw !== undefined) key = raw as AdapterValidKey;
		} else {
			const parts: AdapterValidKey[] = [];
			for (const path of table.keyPath_) {
				const val = getValueAtKeyPathInObject(row, path);
				if (val === undefined) break;
				parts.push(val as AdapterValidKey);
			}
			if (parts.length === table.keyPath_.length) {
				key = parts as unknown as AdapterValidKey;
			}
		}

		if (key !== undefined) {
			// Ensure autoIncrement counter stays ahead of explicit keys.
			if (table.autoIncrement_ && typeof key === "number") {
				if (key >= table.nextAutoId_) {
					table.nextAutoId_ = key + 1;
				}
			}
			return key;
		}

		if (table.autoIncrement_) {
			return table.nextAutoId_++ as unknown as AdapterValidKey;
		}

		throw new Error(`No primary key found for row in table "${tableName}"`);
	}

	/** Insert only if key does not exist. Returns primary key. */
	addRow(
		tableName: string,
		row: StorageTableRow,
		explicitKey?: AdapterValidKey,
	): AdapterValidKey {
		const table = this.requireTable_(tableName);
		const key = this.extractPrimaryKey(tableName, row, explicitKey);
		const keyId = getIdFromAdapterKey(key);

		if (table.rows_.has(keyId)) {
			throw new Error(`Duplicate primary key in table "${tableName}"`);
		}

		this.insertRowInternal_(table, key, row);
		return key;
	}

	/** Upsert. Returns primary key. */
	putRow(
		tableName: string,
		row: StorageTableRow,
		explicitKey?: AdapterValidKey,
	): AdapterValidKey {
		const table = this.requireTable_(tableName);
		const key = this.extractPrimaryKey(tableName, row, explicitKey);
		const keyId = getIdFromAdapterKey(key);

		// Remove old index entries if replacing
		const old = table.rows_.get(keyId);
		if (old) {
			this.removeIndexEntries_(table, keyId, old.row_);
		}

		this.insertRowInternal_(table, key, row);
		return key;
	}

	deleteRow(tableName: string, key: AdapterValidKey): void {
		if (!isValidAdapterKey(key)) {
			throw new Error(`Invalid key for table "${tableName}"`);
		}

		const table = this.tables_.get(tableName);
		if (!table) return;

		const keyId = getIdFromAdapterKey(key);
		const entry = table.rows_.get(keyId);
		if (!entry) return;

		this.removeIndexEntries_(table, keyId, entry.row_);
		table.rows_.delete(keyId);
		const idx = table.sortedKeys_.indexOf(keyId);
		if (idx !== -1) table.sortedKeys_.splice(idx, 1);
	}

	clearTable(tableName: string): void {
		const table = this.tables_.get(tableName);
		if (!table) return;

		for (const [, idx] of table.indexes_) {
			idx.entries_.clear();
		}
		table.rows_.clear();
		table.sortedKeys_ = [];
	}

	getRow(tableName: string, key: AdapterValidKey): StorageTableRow | undefined {
		return this.tables_.get(tableName)?.rows_.get(getIdFromAdapterKey(key))
			?.row_;
	}

	/** Returns the full row entry (key + row) for a given key ID. Used by storage-table for scan/getAll. */
	getRowEntry(tableName: string, keyId: string): StoreRowEntry | undefined {
		return this.tables_.get(tableName)?.rows_.get(keyId);
	}

	countRows(tableName: string, range?: StorageKeyRange): number {
		return this.getMatchingKeyIds_(tableName, range).length;
	}

	hasRow(tableName: string, key: AdapterValidKey): boolean {
		return !!this.tables_.get(tableName)?.rows_.has(getIdFromAdapterKey(key));
	}

	deleteRange(tableName: string, range?: StorageKeyRange): void {
		const table = this.tables_.get(tableName);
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

		const ids = this.getMatchingKeyIds_(tableName, range);
		for (const keyId of ids) {
			const entry = table.rows_.get(keyId);
			if (entry) {
				this.removeIndexEntries_(table, keyId, entry.row_);
				table.rows_.delete(keyId);
			}
		}
		// Remove from sortedKeys
		table.sortedKeys_ = table.sortedKeys_.filter((kId) => !ids.includes(kId));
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
		return this.getMatchingKeyIds_(tableName, range, direction);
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
		const table = this.tables_.get(tableName);
		if (!table) return [];

		const idx = table.indexes_.get(indexName);
		if (!idx) return [];

		const result: Array<{
			indexKey: AdapterValidKey;
			primaryKey: AdapterValidKey;
			primaryKeyId: string;
			row: StorageTableRow;
		}> = [];

		for (const [indexKeyId, pkSet] of idx.entries_) {
			for (const pkId of pkSet) {
				const pkEntry = table.rows_.get(pkId);
				if (!pkEntry) continue;

				// Reconstruct the original index key from the row
				const idxValues = this.extractIndexValues_(pkEntry.row_, idx.keyPath_);
				for (const iv of idxValues) {
					if (iv === undefined || iv === null) continue;
					if (getIdFromAdapterKey(iv) === indexKeyId) {
						result.push({
							indexKey: iv,
							primaryKey: pkEntry.key_,
							primaryKeyId: pkId,
							row: pkEntry.row_,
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
				this.keyInRange_(indexKey, range),
			);
		}

		// Sort: by index key, then by primary key
		filtered.sort((a, b) => {
			const ck = compareAdapterKeys(a.indexKey, b.indexKey);
			if (ck !== 0) return ck;
			return compareAdapterKeys(a.primaryKey, b.primaryKey);
		});

		// When unique is requested, keep only the FIRST record for each
		// distinct index key — the LOWEST primary key per index key (ascending
		// sort). This MUST run before the `prev` reverse so `prevunique` keeps
		// the lowest pk too (spec §6.3/§6.7; WPT dedupe-keep-first).
		if (unique) {
			const seen = new Set<AdapterValidKey>();
			filtered = filtered.filter((entry) => {
				const keyId = getIdFromAdapterKey(entry.indexKey);
				if (seen.has(keyId)) return false;
				seen.add(keyId);
				return true;
			});
		}

		if (direction === "prev") {
			filtered.reverse();
		}

		return filtered;
	}

	// ═══════════════════════════════════════════════════════════════
	// Snapshot support (for transaction rollback)
	// ═══════════════════════════════════════════════════════════════

	clone(): MemoryStore {
		const store = new MemoryStore(this.version_);
		store.tables_ = structuredClone(this.tables_);
		return store;
	}

	restoreFrom(source: MemoryStore): void {
		this.version_ = source.version_;
		this.tables_ = structuredClone(source.tables_);
	}

	// ═══════════════════════════════════════════════════════════════
	//  Private helpers
	// ═══════════════════════════════════════════════════════════════

	private requireTable_(name: string): StoreTableDef {
		const table = this.tables_.get(name);
		if (!table) throw new Error(`Table "${name}" not found`);
		return table;
	}

	private insertRowInternal_(
		table: StoreTableDef,
		key: AdapterValidKey,
		row: StorageTableRow,
	): void {
		const keyId = getIdFromAdapterKey(key);

		// Merge the key into the row for in-line key stores so that
		// read-back (e.g. get()) returns the full record.
		if (table.keyPath_.length === 1) {
			(row as Record<string, unknown>)[table.keyPath_[0] as string] = key;
		} else if (table.keyPath_.length > 1 && isArray(key)) {
			const paths = table.keyPath_;
			const keyArr = key;
			for (let i = 0; i < paths.length; i++) {
				(row as Record<string, unknown>)[paths[i] as string] = keyArr[i];
			}
		}

		// Maintain sortedKeys
		if (!table.rows_.has(keyId)) {
			table.sortedKeys_.push(keyId);
		}

		table.rows_.set(keyId, { key_: key, row_: row });
		this.reindexRow_(table, key, row);
	}

	private reindexRow_(
		table: StoreTableDef,
		key: AdapterValidKey,
		row: StorageTableRow,
	): void {
		const keyId = getIdFromAdapterKey(key);

		for (const [, idx] of table.indexes_) {
			const values = this.extractIndexValues_(row, idx.keyPath_);
			for (const v of values) {
				if (v === undefined || v === null) continue;
				const idxId = getIdFromAdapterKey(v);

				let pkSet = idx.entries_.get(idxId);
				if (!pkSet) {
					pkSet = new Set();
					idx.entries_.set(idxId, pkSet);
				}

				if (idx.unique_ && pkSet.size > 0 && !pkSet.has(keyId)) {
					throw new Error(
						`Unique constraint violation on index "${idx.name_}"`,
					);
				}

				pkSet.add(keyId);
			}
		}
	}

	private removeIndexEntries_(
		table: StoreTableDef,
		pkId: string,
		row: StorageTableRow,
	): void {
		for (const [, idx] of table.indexes_) {
			const values = this.extractIndexValues_(row, idx.keyPath_);
			for (const v of values) {
				if (v == null) continue;
				idx.entries_.get(getIdFromAdapterKey(v))?.delete(pkId);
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
	private extractIndexValues_(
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
		if (isArray(raw)) {
			return raw as (AdapterValidKey | undefined)[];
		}

		return [raw as AdapterValidKey];
	}

	private getMatchingKeyIds_(
		tableName: string,
		range?: StorageKeyRange,
		direction: StorageScanDirection = "next",
	): string[] {
		const table = this.tables_.get(tableName);
		if (!table) return [];

		this.sortSortedKeys_(table);

		let keyIds: string[];
		if (range) {
			keyIds = table.sortedKeys_.filter((kId) => {
				const entry = table.rows_.get(kId);
				if (!entry) return false;
				return this.keyInRange_(entry.key_, range);
			});
		} else {
			keyIds = [...table.sortedKeys_];
		}

		if (direction === "prev") keyIds.reverse();
		return keyIds;
	}

	/**
	 * Check whether a key falls within the given StorageKeyRange.
	 * Handles bounds with both inclusive/exclusive semantics, and `only`.
	 */
	private keyInRange_(key: AdapterValidKey, range: StorageKeyRange): boolean {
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
	private sortSortedKeys_(table: StoreTableDef): void {
		table.sortedKeys_.sort((a, b) => {
			const ka = table.rows_.get(a)?.key_;
			const kb = table.rows_.get(b)?.key_;
			if (!ka || !kb) return 0;
			return compareAdapterKeys(ka, kb);
		});
	}
}
